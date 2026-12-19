package archive

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"
)

const maxFile = 128 << 20

type object = map[string]any

func obj(value any) object { result, _ := value.(map[string]any); return result }
func str(value any) string { result, _ := value.(string); return result }

type entry struct {
	kind, role, at, text, title string
}

func contentText(content any) string {
	if s, ok := content.(string); ok {
		return s
	}
	parts, _ := content.([]any)
	var texts []string
	for _, part := range parts {
		block := obj(part)
		text := str(block["text"])
		switch str(block["type"]) {
		case "toolCall", "tool_use":
			text = "工具调用 · " + str(block["name"])
		case "image", "input_image", "image_url":
			text = "〔图片〕"
		case "thinking":
			text = str(block["thinking"])
		}
		if text != "" {
			texts = append(texts, text)
		}
	}
	return strings.Join(texts, "\n")
}
func projectEntry(agent string, line object) entry {
	e := entry{kind: "event", role: str(line["type"]), at: str(line["timestamp"])}
	var msg object
	if e.role == "message" && str(line["role"]) != "" {
		msg = line
	} else if agent == "pi" {
		switch e.role {
		case "session_info":
			e.title = str(line["name"])
		case "message":
			msg = obj(line["message"])
		case "custom_message":
			e.kind, e.role, e.text = "message", "custom", contentText(line["content"])
		}
	} else {
		payload := obj(line["payload"])
		switch e.role {
		case "response_item":
			switch typ := str(payload["type"]); typ {
			case "message":
				msg = payload
			case "function_call", "custom_tool_call", "local_shell_call", "web_search_call", "function_call_output", "custom_tool_call_output":
				e.kind, e.role = "tool", typ
				e.text = str(payload["name"])
				if e.text == "" {
					e.text = typ
				}
			}
		case "event_msg":
			switch str(payload["type"]) {
			case "user_message":
				e.kind, e.role, e.text = "mirror", "user", str(payload["message"])
			case "agent_message":
				e.kind, e.role, e.text = "mirror", "assistant", str(payload["message"])
			case "thread_name_updated":
				e.title = str(payload["thread_name"])
			}
		}
	}
	if msg != nil {
		e.kind, e.role, e.text = "message", str(msg["role"]), contentText(msg["content"])
		if e.role == "toolResult" || e.role == "tool" {
			e.kind = "tool"
		}
	}
	return e
}

// Some Codex rollouts contain only event_msg. Where both representations exist,
// display the response items and retain the mirrored events in the original record.
const dialogue = `(kind IN ('message','tool') OR (kind='mirror' AND NOT EXISTS
	(SELECT 1 FROM records canonical WHERE canonical.session_key=records.session_key
	 AND canonical.kind='message' AND canonical.pair_key=records.pair_key AND canonical.occurrence=records.occurrence)))`

type Receipt struct {
	ID    int64 `json:"id"`
	Added int   `json:"added"`
}

// ImportFile is the manual, server-side entry point. Folder registration and session
// import share a transaction so an invalid upload cannot leave an empty project.
func (s *Store) ImportFile(ctx context.Context, folder, filename string) (Receipt, error) {
	if !filepath.IsAbs(folder) {
		return Receipt{}, bad("项目目录必须是绝对路径")
	}
	file, err := os.Open(filename)
	if err != nil {
		return Receipt{}, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return Receipt{}, err
	}
	if !info.Mode().IsRegular() {
		return Receipt{}, bad("请选择普通会话文件")
	}
	return s.ingest(ctx, 0, filepath.Clean(folder), io.NewSectionReader(file, 0, info.Size()))
}
func (s *Store) ingest(ctx context.Context, project int64, folder string, reader io.Reader) (Receipt, error) {
	lines := bufio.NewScanner(reader)
	lines.Buffer(make([]byte, 65536), maxFile+1)
	var sessionKey int64
	var oldCount, count int
	var agent, sourceID, oldDigest, title, firstUser string
	hash := sha256.New()
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Receipt{}, err
	}
	defer tx.Rollback()
	if folder != "" {
		_, err = tx.ExecContext(ctx, "INSERT INTO projects(folder,name) VALUES(?,?) ON CONFLICT(folder) DO NOTHING", folder, filepath.Base(folder))
		if err != nil {
			return Receipt{}, err
		}
		if err = tx.QueryRowContext(ctx, "SELECT id FROM projects WHERE folder=?", folder).Scan(&project); err != nil {
			return Receipt{}, err
		}
	}
	if err := tx.QueryRowContext(ctx, canonicalProject, project).Scan(&project); err != nil {
		return Receipt{}, err
	}
	occurrences := make(map[string]int)
	insert, err := tx.PrepareContext(ctx, `INSERT INTO records(session_key,seq,kind,role,at,raw,pair_key,occurrence) VALUES(?,?,?,?,?,?,?,?)`)
	if err != nil {
		return Receipt{}, err
	}
	defer insert.Close()
	for lines.Scan() {
		line := bytes.TrimSpace(lines.Bytes())
		if len(line) == 0 {
			continue
		}
		count++
		var item object
		if !utf8.Valid(line) || json.Unmarshal(line, &item) != nil || item == nil {
			return Receipt{}, bad(fmt.Sprintf("第 %d 条记录不是有效的 JSON 对象", count))
		}
		typ := str(item["type"])
		if count == 1 {
			var start string
			switch typ {
			case "session":
				agent, sourceID, start = "pi", str(item["id"]), str(item["timestamp"])
			case "yoyowiki_session", "aster_session":
				agent, sourceID, start = strings.TrimSpace(str(item["agent"])), str(item["id"]), str(item["timestamp"])
				title = shortTitle(str(item["title"]))
			case "session_meta":
				p := obj(item["payload"])
				agent, sourceID, start = "codex", str(p["id"]), str(p["timestamp"])
				if start == "" {
					start = str(item["timestamp"])
				}
			}
			if agent == "" || strings.TrimSpace(sourceID) == "" {
				return Receipt{}, bad("请选择带有 Agent 和会话 ID 的 JSONL 文件")
			}
			// A re-import through a former project must extend the moved transcript.
			err = tx.QueryRowContext(ctx, `SELECT coalesce((
    SELECT s.project_id FROM sessions s JOIN session_moves h ON s.id=h.session_key
    LEFT JOIN project_merges m ON m.former_id=h.project_id
    WHERE coalesce(m.project_id,h.project_id)=? AND s.agent=? AND s.session_id=?
   ),?)`, project, agent, sourceID, project).Scan(&project)
			if err != nil {
				return Receipt{}, err
			}
			_, err = tx.ExecContext(ctx, `INSERT INTO sessions(project_id,agent,session_id,started_at) VALUES(?,?,?,?) ON CONFLICT(project_id,agent,session_id) DO NOTHING`, project, agent, sourceID, start)
			if err != nil {
				return Receipt{}, err
			}
			err = tx.QueryRowContext(ctx, `SELECT id,record_count,digest FROM sessions WHERE project_id=? AND agent=? AND session_id=?`, project, agent, sourceID).Scan(&sessionKey, &oldCount, &oldDigest)
			if err != nil {
				return Receipt{}, err
			}
		} else if typ == "session" || typ == "session_meta" || typ == "yoyowiki_session" || typ == "aster_session" {
			// Codex can emit updated metadata for the same session.
			if agent != "codex" || typ != "session_meta" || str(obj(item["payload"])["id"]) != sourceID {
				return Receipt{}, bad("一个文件只能包含一个会话")
			}
		}
		hash.Write(line)
		hash.Write([]byte{'\n'})
		if count == oldCount && hex.EncodeToString(hash.Sum(nil)) != oldDigest {
			return Receipt{}, conflict("该会话的历史记录与档案不同，已保留原档案")
		}
		e := projectEntry(agent, item)
		if e.title != "" {
			title = shortTitle(e.title)
		}
		if firstUser == "" && e.role == "user" {
			firstUser = shortTitle(question(e.text))
		}
		var pair string
		var occurrence int
		if agent == "codex" && (e.kind == "message" || e.kind == "mirror") {
			digest := sha256.Sum256([]byte(e.role + "\x00" + e.text))
			pair = hex.EncodeToString(digest[:])
			key := e.kind + pair
			occurrences[key]++
			occurrence = occurrences[key]
		}
		if count > oldCount {
			if _, err = insert.ExecContext(ctx, sessionKey, count, e.kind, e.role, e.at, string(line), pair, occurrence); err != nil {
				return Receipt{}, err
			}
		}
	}
	if err := lines.Err(); err != nil {
		return Receipt{}, err
	}
	if count == 0 {
		return Receipt{}, bad("会话文件为空")
	}
	if count < oldCount {
		return Receipt{}, conflict("该文件比已归档的会话短，已保留完整记录")
	}
	if count == oldCount {
		return Receipt{ID: sessionKey}, nil
	}
	if title == "" {
		title = firstUser
	}
	if title == "" {
		title = sourceID
	}
	_, err = tx.ExecContext(ctx, `UPDATE sessions SET title=?,record_count=?,digest=?,archived_at=?,message_count=(
		SELECT count(*) FROM records WHERE session_key=? AND kind!='tool' AND `+dialogue+`) WHERE id=?`,
		title, count, hex.EncodeToString(hash.Sum(nil)), time.Now().UTC().Format(time.RFC3339Nano), sessionKey, sessionKey)
	if err != nil {
		return Receipt{}, err
	}
	if err = indexSession(ctx, tx, sessionKey, oldCount > 0); err != nil {
		return Receipt{}, err
	}
	return Receipt{ID: sessionKey, Added: count - oldCount}, tx.Commit()
}

type Message struct {
	Seq  int    `json:"seq"`
	Role string `json:"role"`
	At   string `json:"at"`
	Text string `json:"text"`
	Kind string `json:"kind"`
}

func (s *Store) messages(ctx context.Context, session Session, after int, all bool) ([]Message, error) {
	filter := ""
	if !all {
		filter = " AND " + dialogue
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT seq,raw FROM records WHERE session_key=? AND seq>?`+filter+` ORDER BY seq LIMIT 41`, session.ID, after)
	if err != nil {
		return nil, err
	}
	return list(rows, func(row scanner) (Message, error) {
		var seq int
		var raw string
		if err := row.Scan(&seq, &raw); err != nil {
			return Message{}, err
		}
		var item object
		if err := json.Unmarshal([]byte(raw), &item); err != nil {
			return Message{}, err
		}
		e := projectEntry(session.Agent, item)
		if all || e.text == "" || e.kind == "tool" && session.Agent == "codex" {
			e.text = raw
		}
		return Message{Seq: seq, Role: e.role, At: e.at, Text: e.text, Kind: e.kind}, nil
	})
}
