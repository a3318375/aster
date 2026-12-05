package wiki

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestRawDirectoryPolicy(t *testing.T) {
	for _, name := range []string{"raw", "Raw/source.md", "RAW/子目录/条目.md", "rAw"} {
		if !readOnly(name) {
			t.Errorf("%q should be read-only", name)
		}
	}
	for _, name := range []string{"raw-notes/a.md", "wiki/Raw/索引.md"} {
		if readOnly(name) {
			t.Errorf("%q should be writable", name)
		}
	}
}

func TestTreeRemoval(t *testing.T) {
	root, err := os.OpenRoot(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { root.Close() })
	s := Store{Root: root}
	folder := "wiki/例子"
	if err := s.CreateFolder(folder); err != nil {
		t.Fatal(err)
	}
	if err := s.CreateFolder(folder); !errors.Is(err, fs.ErrExist) {
		t.Fatalf("duplicate: %v", err)
	}
	tree, err := s.Tree()
	if err != nil || !slices.Contains(tree.Folders, folder) || len(tree.Notes) != 0 {
		t.Fatalf("empty folder: %+v %v", tree, err)
	}
	if _, err := s.Write(folder+"/内容.md", "# 正文", "", true); err != nil {
		t.Fatal(err)
	}
	v1, err := s.PreviewRemoval(folder, "folder")
	if err != nil || v1.Files != 1 {
		t.Fatalf("preview: %+v %v", v1, err)
	}
	if err := s.CreateFolder(folder + "/子目录"); err != nil {
		t.Fatal(err)
	}
	if err := s.Trash(folder, "folder", v1.Version); !errors.Is(err, ErrEntryChanged) {
		t.Fatalf("stale confirmation: %v", err)
	}
	if err := root.Symlink(t.TempDir(), folder+"/外部链接"); err != nil {
		t.Fatal(err)
	}
	v2, err := s.PreviewRemoval(folder, "folder")
	if err != nil || v2.Folders != 1 || v2.Files != 2 {
		t.Fatalf("nested preview: %+v %v", v2, err)
	}
	if err := s.Trash(folder, "folder", v2.Version); err != nil {
		t.Fatal(err)
	}
	tree, err = s.Tree()
	if err != nil || !slices.Equal(tree.Folders, []string{"wiki"}) || len(tree.Notes) != 0 {
		t.Fatalf("trash leaked: %+v %v", tree, err)
	}
	entries, err := fs.ReadDir(root.FS(), ".trash")
	if err != nil || len(entries) != 1 {
		t.Fatalf("recycle: %+v %v", entries, err)
	}
	saved, err := root.ReadFile(filepath.Join(".trash", entries[0].Name(), folder, "内容.md"))
	if err != nil || string(saved) != "# 正文" {
		t.Fatalf("recovery: %v %q", err, saved)
	}

	for _, path := range []string{".", "wiki", "raw", "raw/source.md", "../elsewhere", ".trash", "AGENTS.md"} {
		if _, err := s.PreviewRemoval(path, "folder"); err == nil {
			t.Fatalf("accepted protected path %q", path)
		}
	}
	if err := root.Symlink("wiki", "shortcut"); err != nil {
		t.Fatal(err)
	}
	if err := s.CreateFolder("shortcut/nested"); !errors.Is(err, ErrPath) {
		t.Fatalf("symlink creation: %v", err)
	}
	if err := s.CreateFolder("raw/new"); !errors.Is(err, ErrReadOnly) {
		t.Fatalf("read-only creation: %v", err)
	}
}
