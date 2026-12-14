package archive

import (
	"context"
	"database/sql"
	"errors"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	_ "modernc.org/sqlite"
)

type Store struct {
	DB          *sql.DB
	ProjectsDir string
}

func Open(filename, projectsDir string) (*Store, error) {
	filename, err := filepath.Abs(filename)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(filename), 0700); err != nil {
		return nil, err
	}
	file, err := os.OpenFile(filename, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	if err := file.Close(); err != nil {
		return nil, err
	}
	return openDatabase(sqliteURL(filename), projectsDir)
}
func sqliteURL(filename string) string {
	pathname := filepath.ToSlash(filename)
	if !strings.HasPrefix(pathname, "/") {
		pathname = "/" + pathname
	}
	return (&url.URL{Scheme: "file", Path: pathname}).String()
}
func openDatabase(fileURL, projectsDir string) (*Store, error) {
	db, err := sql.Open("sqlite", fileURL+"?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)&_txlock=immediate")
	if err != nil {
		return nil, err
	}
	// Imports commit all records and their counts in the same transaction.
	_, err = db.Exec(`BEGIN IMMEDIATE;
	CREATE TABLE IF NOT EXISTS projects (
		id INTEGER PRIMARY KEY, folder TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
		summary TEXT NOT NULL DEFAULT '', wiki_path TEXT NOT NULL DEFAULT ''
	);
	CREATE TABLE IF NOT EXISTS project_merges (
		former_id INTEGER PRIMARY KEY REFERENCES projects(id),
		project_id INTEGER NOT NULL REFERENCES projects(id), CHECK(former_id != project_id)
	);
	CREATE TABLE IF NOT EXISTS sessions (
		id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id),
		agent TEXT NOT NULL, session_id TEXT NOT NULL, title TEXT NOT NULL DEFAULT '',
		started_at TEXT NOT NULL, archived_at TEXT NOT NULL DEFAULT '',
		record_count INTEGER NOT NULL DEFAULT 0, message_count INTEGER NOT NULL DEFAULT 0,
		digest TEXT NOT NULL DEFAULT '', UNIQUE(project_id,agent,session_id)
	);
	CREATE INDEX IF NOT EXISTS sessions_recent ON sessions(project_id,archived_at DESC,id DESC);
	CREATE TABLE IF NOT EXISTS records (
		session_key INTEGER NOT NULL REFERENCES sessions(id), seq INTEGER NOT NULL,
		role TEXT NOT NULL, kind TEXT NOT NULL, at TEXT NOT NULL, raw TEXT NOT NULL, pair_key TEXT NOT NULL, occurrence INTEGER NOT NULL,
		PRIMARY KEY(session_key,seq)
	) WITHOUT ROWID;
	CREATE TABLE IF NOT EXISTS session_info (
  session_key INTEGER PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  parent TEXT NOT NULL, kind TEXT NOT NULL, incomplete INTEGER NOT NULL
 );
 CREATE INDEX IF NOT EXISTS session_parent ON session_info(parent);
 CREATE VIRTUAL TABLE IF NOT EXISTS transcript_fts USING fts5(body,session_key UNINDEXED,seq UNINDEXED,tokenize='trigram');
 CREATE TABLE IF NOT EXISTS session_moves (
  session_key INTEGER NOT NULL REFERENCES sessions(id), project_id INTEGER NOT NULL REFERENCES projects(id),
  PRIMARY KEY(session_key,project_id)
 );
 CREATE INDEX IF NOT EXISTS records_pair ON records(session_key,kind,pair_key,occurrence);
	COMMIT;`)
	if err != nil {
		db.Close()
		return nil, err
	}
	store := &Store{DB: db, ProjectsDir: projectsDir}
	if err = store.indexMissing(context.Background()); err != nil {
		db.Close()
		return nil, err
	}
	return store, nil
}

type ProjectInput struct {
	Folder   string `json:"folder"`
	Name     string `json:"name"`
	Summary  string `json:"summary"`
	WikiPath string `json:"wikiPath"`
}
type Project struct {
	ProjectInput
	ID       int64  `json:"id"`
	Sessions int    `json:"sessions"`
	Messages int    `json:"messages"`
	Recent   string `json:"recent"`
	Other    int    `json:"other"`
}
type Session struct {
	ID         int64  `json:"id"`
	Agent      string `json:"agent"`
	SessionID  string `json:"sessionId"`
	Title      string `json:"title"`
	Started    string `json:"started"`
	Archived   string `json:"archived"`
	Records    int    `json:"records"`
	Messages   int    `json:"messages"`
	Kind       string `json:"kind"`
	Incomplete bool   `json:"incomplete"`
	Children   int    `json:"children"`
}

// Retired folders and historical URLs still resolve to the surviving archive.
const canonicalProject = `SELECT coalesce(m.project_id,p.id) FROM projects p LEFT JOIN project_merges m ON m.former_id=p.id WHERE p.id=?`
const projectQuery = `SELECT p.id,p.folder,p.name,p.summary,p.wiki_path,
	count(s.id) FILTER(WHERE i.kind='main' AND i.incomplete=0),
 coalesce(sum(s.message_count) FILTER(WHERE i.kind='main' AND i.incomplete=0),0),
 coalesce(max(s.archived_at),'') AS recent,count(s.id) FILTER(WHERE i.kind!='main' OR i.incomplete=1)
	FROM projects p LEFT JOIN sessions s ON s.project_id=p.id LEFT JOIN session_info i ON i.session_key=s.id `
const sessionQuery = `SELECT id,agent,session_id,title,started_at,archived_at,record_count,message_count,kind,incomplete,
 (SELECT count(*) FROM session_info child JOIN sessions c ON c.id=child.session_key WHERE child.parent=sessions.session_id AND c.agent=sessions.agent AND c.project_id=sessions.project_id)
 FROM sessions JOIN session_info ON session_key=id `

type scanner interface{ Scan(...any) error }

func readProject(row scanner) (Project, error) {
	var p Project
	err := row.Scan(&p.ID, &p.Folder, &p.Name, &p.Summary, &p.WikiPath, &p.Sessions, &p.Messages, &p.Recent, &p.Other)
	return p, err
}
func readSession(row scanner) (Session, error) {
	var s Session
	err := row.Scan(&s.ID, &s.Agent, &s.SessionID, &s.Title, &s.Started, &s.Archived, &s.Records, &s.Messages, &s.Kind, &s.Incomplete, &s.Children)
	return s, err
}
func list[T any](rows *sql.Rows, read func(scanner) (T, error)) ([]T, error) {
	defer rows.Close()
	out := []T{}
	for rows.Next() {
		item, err := read(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (s *Store) saveProject(ctx context.Context, id int64, p ProjectInput) (int64, error) {
	p.Name = strings.TrimSpace(p.Name)
	p.WikiPath = strings.TrimSpace(p.WikiPath)
	if p.WikiPath != "" && (!fs.ValidPath(p.WikiPath) || !strings.HasPrefix(p.WikiPath, "wiki/projects/") || strings.ContainsAny(p.WikiPath, "\\\x00\r\n")) {
		return 0, bad("关联路径应位于 wiki/projects/ 下")
	}
	if id == 0 {
		folder := strings.TrimSpace(p.Folder)
		if !filepath.IsAbs(folder) || strings.ContainsAny(folder, "\x00\r\n") {
			return 0, bad("请填写服务器上的项目绝对路径")
		}
		p.Folder = filepath.Clean(folder)
		if p.Name == "" {
			p.Name = filepath.Base(p.Folder)
		}
		err := s.DB.QueryRowContext(ctx, `INSERT INTO projects(folder,name,summary,wiki_path) VALUES(?,?,?,?) ON CONFLICT(folder) DO NOTHING RETURNING id`, p.Folder, p.Name, p.Summary, p.WikiPath).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			return 0, conflict("该目录已登记为项目")
		}
		return id, err
	}
	// The folder identifies the project. Editing a description cannot merge two folders.
	result, err := s.DB.ExecContext(ctx, `UPDATE projects SET name=coalesce(nullif(?,''),name),summary=?,wiki_path=? WHERE id=? AND (?='' OR folder=?)`, p.Name, p.Summary, p.WikiPath, id, p.Folder, p.Folder)
	if err != nil {
		return 0, err
	}
	n, err := result.RowsAffected()
	if err == nil && n == 0 {
		return 0, sql.ErrNoRows
	}
	return id, err
}

func (s *Store) discover(ctx context.Context) (int64, error) {
	if s.ProjectsDir == "" {
		return 0, bad("启动时用 -projects-dir 指定项目父目录")
	}
	root, err := filepath.Abs(s.ProjectsDir)
	if err != nil {
		return 0, err
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return 0, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	var count int64
	for _, entry := range entries {
		if !entry.IsDir() || strings.HasPrefix(entry.Name(), ".") {
			continue
		}
		result, err := tx.ExecContext(ctx, `INSERT INTO projects(folder,name) VALUES(?,?) ON CONFLICT(folder) DO NOTHING`, filepath.Join(root, entry.Name()), entry.Name())
		if err != nil {
			return 0, err
		}
		n, err := result.RowsAffected()
		if err != nil {
			return 0, err
		}
		count += n
	}
	return count, tx.Commit()
}

// Wiki paths are opaque references. Only the browser opens a linked note on user request.
func shortTitle(text string) string {
	words := strings.Fields(text)
	line := []rune(strings.Join(words, " "))
	if len(line) > 72 {
		return string(line[:72]) + "…"
	}
	return string(line)
}
