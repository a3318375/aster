package archive

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"
	"unicode/utf8"
)

// Keep derived metadata separate from the immutable JSONL history.
func (s *Store) indexMissing(ctx context.Context) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	rows, err := tx.QueryContext(ctx, `SELECT id FROM sessions WHERE id NOT IN (SELECT session_key FROM session_info)`)
	if err != nil {
		return err
	}
	keys, err := list(rows, func(row scanner) (int64, error) { var id int64; err := row.Scan(&id); return id, err })
	if err != nil {
		return err
	}
	for _, id := range keys {
		if err = indexSession(ctx, tx, id, false); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func question(text string) string {
	text = strings.TrimSpace(text)
	for _, prefix := range []string{"<environment_context>", "<external_codex", "<recommended_plugins>", "<skills_instructions>", "<permissions instructions>", "<subagent_notification>", "<turn_aborted>", "# AGENTS.md instructions for ", "The following is the Codex agent history", "<app-context>", "<user_shell_command>"} {
		if strings.HasPrefix(text, prefix) {
			return ""
		}
	}
	for _, marker := range []string{"## My request for Codex:", "# My request for Codex:"} {
		if _, rest, ok := strings.Cut(text, marker); ok {
			return strings.TrimSpace(rest)
		}
	}
	if strings.HasPrefix(text, "# Files mentioned by the user:") || strings.HasPrefix(text, "# Files pasted by the user:") {
		return ""
	}
	return text
}

func indexSession(ctx context.Context, tx *sql.Tx, id int64, replace bool) error {
	var agent, title, sourceID string
	var meta []byte
	err := tx.QueryRowContext(ctx, `SELECT agent,title,session_id,raw FROM sessions JOIN records ON session_key=id AND seq=1 WHERE id=?`, id).Scan(&agent, &title, &sourceID, &meta)
	if err != nil {
		return err
	}
	var head object
	if err = json.Unmarshal(meta, &head); err != nil {
		return err
	}
	payload := obj(head["payload"])
	parent := str(payload["parent_thread_id"])
	sub := obj(obj(payload["source"])["subagent"])
	if parent == "" {
		parent = str(obj(sub["thread_spawn"])["parent_thread_id"])
	}
	if parent == "" {
		parent = str(head["parent_thread_id"])
	}
	kind := "main"
	if parent != "" || sub != nil {
		kind = "child"
		if str(payload["thread_source"]) == "guardian_review" || str(sub["other"]) == "guardian" {
			kind = "review"
		}
	}
	if replace {
		if _, err = tx.ExecContext(ctx, "DELETE FROM transcript_fts WHERE session_key=?", id); err != nil {
			return err
		}
	}
	rows, err := tx.QueryContext(ctx, `SELECT seq,raw FROM records WHERE session_key=? AND role IN ('user','assistant') AND `+dialogue+` ORDER BY seq`, id)
	if err != nil {
		return err
	}
	defer rows.Close()
	var first string
	answered := false
	for rows.Next() {
		var seq int
		var raw []byte
		if err = rows.Scan(&seq, &raw); err != nil {
			return err
		}
		var item object
		if err = json.Unmarshal(raw, &item); err != nil {
			return err
		}
		// Only index text visible in the conversation, never tool arguments or reasoning blocks.
		msg := obj(item["message"])
		if msg == nil {
			msg = obj(item["payload"])
		}
		if msg == nil {
			msg = item
		}
		if blocks, ok := msg["content"].([]any); ok {
			var text []string
			for _, b := range blocks {
				block := obj(b)
				switch str(block["type"]) {
				case "thinking", "toolCall", "tool_use", "reasoning":
					continue
				}
				if part := str(block["text"]); part != "" {
					text = append(text, part)
				}
			}
			msg["content"] = strings.Join(text, "\n")
		}
		e := projectEntry(agent, item)
		text := strings.TrimSpace(e.text)
		if e.role == "user" {
			text = question(text)
			if first == "" {
				first = shortTitle(text)
			}
		} else if text != "" {
			answered = true
		}
		if text != "" && kind == "main" {
			if _, err = tx.ExecContext(ctx, "INSERT INTO transcript_fts(body,session_key,seq) VALUES(?,?,?)", text, id, seq); err != nil {
				return err
			}
		}
	}
	if err = rows.Err(); err != nil {
		return err
	}
	if kind == "review" {
		title = "自动审查"
	} else if question(title) == "" || title == sourceID || strings.HasPrefix(title, "<") {
		title = first
		if title == "" {
			title = "未命名会话"
		}
	}
	if _, err = tx.ExecContext(ctx, "UPDATE sessions SET title=? WHERE id=?", title, id); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO session_info(session_key,parent,kind,incomplete) VALUES(?,?,?,?)
 ON CONFLICT(session_key) DO UPDATE SET parent=excluded.parent,kind=excluded.kind,incomplete=excluded.incomplete`, id, parent, kind, !answered)
	return err
}

type Hit struct {
	Project int64  `json:"project"`
	Name    string `json:"name"`
	Session int64  `json:"session"`
	Title   string `json:"title"`
	Seq     int    `json:"seq"`
	Excerpt string `json:"excerpt"`
}

func (s *Store) Search(ctx context.Context, q string) ([]Hit, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id,name,0,'',0,summary FROM projects WHERE id NOT IN (SELECT former_id FROM project_merges)
 AND (instr(lower(name),lower(?))>0 OR instr(lower(summary),lower(?))>0) ORDER BY name LIMIT 12`, q, q)
	if err != nil {
		return nil, err
	}
	read := func(r scanner) (Hit, error) {
		var h Hit
		err := r.Scan(&h.Project, &h.Name, &h.Session, &h.Title, &h.Seq, &h.Excerpt)
		return h, err
	}
	hits, err := list(rows, read)
	if err != nil {
		return nil, err
	}
	// Literal queries keep SQL/FTS punctuation in code, paths and natural language intact.
	match := "transcript_fts MATCH ?"
	term := "\"" + strings.ReplaceAll(q, "\"", "\"\"") + "\""
	if utf8.RuneCountInString(q) < 3 {
		match = "instr(lower(body),lower(?))>0"
		term = q
	}
	rows, err = s.DB.QueryContext(ctx, `SELECT p.id,p.name,s.id,s.title,0,'' FROM sessions s JOIN session_info i ON i.session_key=s.id JOIN projects p ON p.id=s.project_id
 WHERE i.kind='main' AND i.incomplete=0 AND instr(lower(s.title),lower(?))>0 ORDER BY s.archived_at DESC LIMIT 12`, q)
	if err != nil {
		return nil, err
	}
	titles, err := list(rows, read)
	if err != nil {
		return nil, err
	}
	rows, err = s.DB.QueryContext(ctx, `SELECT p.id,p.name,s.id,s.title,f.seq,substr(f.body,max(1,instr(lower(f.body),lower(?))-30),110)
 FROM transcript_fts f JOIN sessions s ON s.id=f.session_key JOIN projects p ON p.id=s.project_id JOIN session_info i ON i.session_key=s.id
 WHERE i.kind='main' AND i.incomplete=0 AND `+match+` ORDER BY s.archived_at DESC,s.id,f.seq LIMIT 60`, q, term)
	if err != nil {
		return nil, err
	}
	body, err := list(rows, read)
	if err != nil {
		return nil, err
	}
	return append(append(hits, titles...), body...), nil
}
