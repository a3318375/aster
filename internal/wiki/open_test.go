package wiki

import (
	"os"
	"path/filepath"
	"testing"
)

func TestOpenVault(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "new", "vault")
	root, err := OpenVault(dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"wiki/index.md", "wiki/log.md", "AGENTS.md", ".gitignore", "灵感/.gitkeep"} {
		if _, err := root.Stat(name); err != nil {
			t.Fatal(err)
		}
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if entry.IsDir() && entry.Name() != "灵感" && entry.Name() != "wiki" {
			t.Fatalf("unexpected starter folder %q", entry.Name())
		}
	}
	root.Close()
	name := filepath.Join(dir, "wiki", "index.md")
	if err := os.WriteFile(name, []byte("# 我的文章"), 0600); err != nil {
		t.Fatal(err)
	}
	root, err = OpenVault(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	data, err := root.ReadFile("wiki/index.md")
	if err != nil || string(data) != "# 我的文章" {
		t.Fatalf("existing note changed: %q, %v", data, err)
	}
	empty := t.TempDir()
	existing, err := OpenVault(empty)
	if err != nil {
		t.Fatal(err)
	}
	existing.Close()
	files, err := os.ReadDir(empty)
	if err != nil || len(files) != 0 {
		t.Fatal("existing vault was populated")
	}
}
