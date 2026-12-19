package archive

import (
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"log"
	"mime"
	"net/http"
	"os"
	"strconv"
)

type problem struct {
	status  int
	message string
}

func (p problem) Error() string { return p.message }
func bad(s string) error        { return problem{400, s} }
func conflict(s string) error   { return problem{409, s} }

type endpoint func(*http.Request) (any, error)

func route(mux *http.ServeMux, pattern string, fn endpoint) {
	mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
		limit := int64(64 << 10)
		if pattern == "POST /api/projects/{project}/sessions" {
			limit = maxFile
		}
		r.Body = http.MaxBytesReader(w, r.Body, limit)
		data, err := fn(r)
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		if err != nil {
			p := problem{500, "项目档案读写失败"}
			var tooLarge *http.MaxBytesError
			switch {
			case errors.As(err, &tooLarge):
				p = problem{413, "文件超过大小上限"}
			case errors.Is(err, sql.ErrNoRows):
				p = problem{404, "项目或会话不存在"}
			case errors.As(err, &p):
			default:
				log.Print("archive: ", err)
			}
			w.WriteHeader(p.status)
			data = map[string]string{"error": p.message}
		}
		_ = json.NewEncoder(w).Encode(data)
	})
}
func paramID(r *http.Request, name string) (int64, error) {
	n, err := strconv.ParseInt(r.PathValue(name), 10, 64)
	if err != nil || n < 1 {
		return 0, bad("无效的档案编号")
	}
	return n, nil
}
func (s *Store) requestedProject(r *http.Request) (int64, error) {
	id, err := paramID(r, "project")
	if err != nil {
		return 0, err
	}
	err = s.DB.QueryRowContext(r.Context(), canonicalProject, id).Scan(&id)
	return id, err
}
func cursor(r *http.Request) (int, error) {
	t := r.URL.Query().Get("after")
	if t == "" {
		return 0, nil
	}
	n, err := strconv.Atoi(t)
	if err != nil || n < 0 {
		return 0, bad("无效的分页位置")
	}
	return n, nil
}
func hasType(r *http.Request, expected string) bool {
	typ, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	return typ == expected
}
func (s *Store) Register(mux *http.ServeMux) {
	route(mux, "DELETE /api/projects/{project}", func(r *http.Request) (any, error) {
		id, err := paramID(r, "project")
		if err != nil {
			return nil, err
		}
		return true, s.DeleteEmpty(r.Context(), id)
	})
	for _, pattern := range []string{"POST /api/projects/{project}/merge/{target}", "POST /api/projects/{project}/sessions/{session}/move/{target}"} {
		route(mux, pattern, func(r *http.Request) (any, error) {
			if !hasType(r, "application/json") {
				return nil, bad("需要 JSON 请求")
			}
			id, err := paramID(r, "project")
			if err != nil {
				return nil, err
			}
			target, err := paramID(r, "target")
			if err != nil {
				return nil, err
			}
			if r.PathValue("session") == "" {
				return true, s.Merge(r.Context(), id, target)
			}
			sid, err := paramID(r, "session")
			if err != nil {
				return nil, err
			}
			return true, s.Move(r.Context(), id, sid, target)
		})
	}
	route(mux, "GET /api/projects", func(r *http.Request) (any, error) {
		rows, err := s.DB.QueryContext(r.Context(), projectQuery+" WHERE p.id NOT IN (SELECT former_id FROM project_merges) GROUP BY p.id ORDER BY recent DESC,p.name COLLATE NOCASE,p.id")
		if err != nil {
			return nil, err
		}
		items, err := list(rows, readProject)
		return map[string]any{"projects": items, "canDiscover": s.ProjectsDir != ""}, err
	})
	save := func(r *http.Request) (any, error) {
		if !hasType(r, "application/json") {
			return nil, problem{415, "需要 JSON 项目资料"}
		}
		var input ProjectInput
		b, err := io.ReadAll(r.Body)
		if err != nil {
			return nil, err
		}
		if json.Unmarshal(b, &input) != nil {
			return nil, bad("项目资料格式无效")
		}
		var id int64
		if r.Method == "PUT" {
			id, err = s.requestedProject(r)
			if err != nil {
				return nil, err
			}
		}
		id, err = s.saveProject(r.Context(), id, input)
		return map[string]int64{"id": id}, err
	}
	route(mux, "POST /api/projects", save)
	route(mux, "PUT /api/projects/{project}", save)
	route(mux, "POST /api/projects/discover", func(r *http.Request) (any, error) {
		n, err := s.discover(r.Context())
		return map[string]int64{"added": n}, err
	})
	route(mux, "GET /api/projects/{project}", func(r *http.Request) (any, error) {
		id, err := s.requestedProject(r)
		if err != nil {
			return nil, err
		}
		offset, err := cursor(r)
		if err != nil {
			return nil, err
		}
		p, err := readProject(s.DB.QueryRowContext(r.Context(), projectQuery+" WHERE p.id=? GROUP BY p.id", id))
		if err != nil {
			return nil, err
		}
		filter := " AND kind='main' AND incomplete=0"
		if r.URL.Query().Get("other") == "1" {
			filter = " AND (kind!='main' OR incomplete=1)"
		}
		rows, err := s.DB.QueryContext(r.Context(), sessionQuery+" WHERE project_id=?"+filter+" ORDER BY archived_at DESC,id DESC LIMIT 40 OFFSET ?", id, offset)
		if err != nil {
			return nil, err
		}
		items, err := list(rows, readSession)
		return map[string]any{"project": p, "sessions": items}, err
	})
	route(mux, "POST /api/projects/{project}/sessions", func(r *http.Request) (any, error) {
		id, err := s.requestedProject(r)
		if err != nil {
			return nil, err
		}
		if !hasType(r, "application/x-ndjson") {
			return nil, problem{415, "需要 application/x-ndjson 会话文件"}
		}
		// Receive slow LAN uploads before acquiring the SQLite write lock.
		tmp, err := os.CreateTemp("", "yoyowiki-import-*")
		if err != nil {
			return nil, err
		}
		defer os.Remove(tmp.Name())
		defer tmp.Close()
		if _, err = io.Copy(tmp, r.Body); err != nil {
			return nil, err
		}
		if _, err = tmp.Seek(0, io.SeekStart); err != nil {
			return nil, err
		}
		return s.ingest(r.Context(), id, "", tmp)
	})
	route(mux, "GET /api/projects/{project}/sessions/{session}", func(r *http.Request) (any, error) {
		id, err := s.requestedProject(r)
		if err != nil {
			return nil, err
		}
		sid, err := paramID(r, "session")
		if err != nil {
			return nil, err
		}
		after, err := cursor(r)
		if err != nil {
			return nil, err
		}
		id, err = s.SessionProject(r.Context(), id, sid)
		if err != nil {
			return nil, err
		}
		session, err := readSession(s.DB.QueryRowContext(r.Context(), sessionQuery+" WHERE project_id=? AND id=?", id, sid))
		if err != nil {
			return nil, err
		}
		p, err := readProject(s.DB.QueryRowContext(r.Context(), projectQuery+" WHERE p.id=? GROUP BY p.id", id))
		if err != nil {
			return nil, err
		}
		msgs, err := s.messages(r.Context(), session, after, r.URL.Query().Get("all") == "1")
		if err != nil {
			return nil, err
		}
		next := 0
		if len(msgs) > 40 {
			msgs = msgs[:40]
			next = msgs[39].Seq
		}
		var children []Session
		if session.Children > 0 {
			rows, err := s.DB.QueryContext(r.Context(), sessionQuery+" WHERE project_id=? AND agent=? AND parent=? ORDER BY started_at,id", id, session.Agent, session.SessionID)
			if err != nil {
				return nil, err
			}
			children, err = list(rows, readSession)
			if err != nil {
				return nil, err
			}
		}
		return map[string]any{"project": p, "session": session, "messages": msgs, "next": next, "children": children}, nil
	})
}
