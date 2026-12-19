package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"yoyowiki/internal/wiki"
)

func TestSharedVault(t *testing.T) {
	dir := t.TempDir()
	for path, body := range map[string]string{
		"wiki/a.md": "# 起点\n\n[[b|目标]] 与 [[缺页]]。\n\n`[[行内示例]]`\n\n```md\n[[代码示例]]\n```\n",
		"wiki/b.md": "# 目标\n", "raw/source.md": "# 原件\n", "AGENTS.md": "# 约定\n",
	} {
		name := filepath.Join(dir, path)
		if err := os.MkdirAll(filepath.Dir(name), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(name, []byte(body), 0644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink(t.TempDir(), filepath.Join(dir, "linked")); err != nil {
		t.Fatal(err)
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	app := handlers(&wiki.Store{Root: root}, nil)
	call := func(method, url string, input any, want int) []byte {
		t.Helper()
		body, err := json.Marshal(input)
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(method, url, strings.NewReader(string(body)))
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		app.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("%s %s = %d, want %d: %s", method, url, w.Code, want, w.Body.String())
		}
		return w.Body.Bytes()
	}
	var notes []wiki.Note
	if err := json.Unmarshal(call("GET", "/api/notes", nil, 200), &notes); err != nil {
		t.Fatal(err)
	}
	if len(notes) != 3 {
		t.Fatalf("unexpected catalog: %+v", notes)
	}
	var a wiki.Note
	for _, n := range notes {
		if n.Path == "wiki/a.md" {
			a = n
		}
	}
	if a.Title != "起点" || len(a.Links) != 2 || a.Links[0].Path != "wiki/b.md" || a.Links[1].Path != "" {
		t.Fatalf("unexpected links: %+v", a)
	}
	input := map[string]string{"path": "wiki/sub/c.md", "content": "# 新笔记\n\n[[起点]]"}
	var doc wiki.Document
	if err := json.Unmarshal(call("POST", "/api/notes", input, 201), &doc); err != nil {
		t.Fatal(err)
	}
	call("POST", "/api/notes", input, 409)
	input["version"] = doc.Version
	input["content"] += "\n浏览器更新"
	if err := json.Unmarshal(call("PUT", "/api/note", input, 200), &doc); err != nil {
		t.Fatal(err)
	}
	input["version"] = doc.Version
	if err := os.WriteFile(filepath.Join(dir, "wiki/sub/c.md"), []byte("助手更新"), 0644); err != nil {
		t.Fatal(err)
	}
	call("PUT", "/api/note", input, 409)
	if err := json.Unmarshal(call("GET", "/api/note?path=wiki/sub/c.md", nil, 200), &doc); err != nil || doc.Content != "助手更新" {
		t.Fatalf("external content lost: %+v, %v", doc, err)
	}
	for _, path := range []string{"raw/source.md", "raw/new.md"} {
		input["path"] = path
		call("POST", "/api/notes", input, 403)
		call("PUT", "/api/note", input, 403)
	}
	for _, path := range []string{"../escape.md", "linked/file.md", "AGENTS.md", ".hidden.md"} {
		input["path"] = path
		call("POST", "/api/notes", input, 400)
	}
	call("GET", "/api/missing", nil, http.StatusNotFound)
}

func TestDefaultDataPath(t *testing.T) {
	home := t.TempDir()
	old := filepath.Join(home, "Aster", "vault")
	current := filepath.Join(home, "YoyoWiki", "vault")
	if got := defaultDataPath(home, "vault"); got != current {
		t.Fatal(got)
	}
	if err := os.MkdirAll(old, 0700); err != nil {
		t.Fatal(err)
	}
	if got := defaultDataPath(home, "vault"); got != old {
		t.Fatal(got)
	}
	if got := defaultArchiveDB(home); got != filepath.Join(home, "YoyoWiki", "projects.sqlite3") {
		t.Fatal(got)
	}
	if err := os.MkdirAll(current, 0700); err != nil {
		t.Fatal(err)
	}
	if got := defaultDataPath(home, "vault"); got != current {
		t.Fatal(got)
	}
}
