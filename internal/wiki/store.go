package wiki

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

type Link struct {
	Target string `json:"target"`
	Path   string `json:"path,omitempty"`
}
type Note struct {
	Path     string    `json:"path"`
	Title    string    `json:"title"`
	Updated  time.Time `json:"updated"`
	Version  string    `json:"version"`
	Links    []Link    `json:"links"`
	ReadOnly bool      `json:"readOnly"`
}
type Document struct {
	Content string `json:"content"`
	Version string `json:"version"`
}
type Store struct {
	Root *os.Root
	mu   sync.RWMutex
}

var ErrPath = errors.New("路径无效")
var ErrConflict = errors.New("文件已有新版本，草稿已保留。请复制草稿后重新载入。")
var ErrReadOnly = errors.New("原始资料为只读")

const MaxBytes = 4 << 20

func visiblePath(name string) bool {
	if !fs.ValidPath(name) || strings.ContainsAny(name, "\\\x00\r\n") {
		return false
	}
	for _, part := range strings.Split(name, "/") {
		if strings.HasPrefix(part, ".") {
			return false
		}
	}
	return !strings.EqualFold(path.Base(name), "AGENTS.md")
}
func valid(name string) bool { return visiblePath(name) && strings.EqualFold(path.Ext(name), ".md") }
func readOnly(name string) bool {
	first, _, _ := strings.Cut(name, "/")
	return strings.EqualFold(first, "raw")
}
func version(data []byte) string { return fmt.Sprintf("%x", sha256.Sum256(data)) }

// Check each component without following symbolic links. os.Root also confines all file operations.
func (s *Store) check(name string) error {
	if !valid(name) {
		return ErrPath
	}
	return s.checkComponents(name, false)
}

func (s *Store) checkComponents(name string, directory bool) error {
	if !visiblePath(name) {
		return ErrPath
	}
	current := ""
	for _, part := range strings.Split(name, "/") {
		current = path.Join(current, part)
		info, err := s.Root.Lstat(current)
		if errors.Is(err, fs.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return ErrPath
		}
		wantDir := current != name || directory
		if (wantDir && !info.IsDir()) || (!wantDir && !info.Mode().IsRegular()) {
			return ErrPath
		}
	}
	return nil
}

type Tree struct {
	Notes   []Note   `json:"notes"`
	Folders []string `json:"folders"`
}

func (s *Store) Index() ([]Note, error) {
	tree, err := s.Tree()
	return tree.Notes, err
}
func (s *Store) Tree() (Tree, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	tree := Tree{Notes: []Note{}, Folders: []string{}}
	err := fs.WalkDir(s.Root.FS(), ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			if name != "." {
				if !visiblePath(name) {
					return fs.SkipDir
				}
				tree.Folders = append(tree.Folders, name)
			}
			return nil
		}
		if !d.Type().IsRegular() || !valid(name) {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		if info.Size() > MaxBytes {
			return nil
		}
		content, err := s.Root.ReadFile(name)
		if err != nil {
			return err
		}
		if !utf8.Valid(content) {
			return nil
		}
		title, links := describe(name, content)
		tree.Notes = append(tree.Notes, Note{name, title, info.ModTime(), version(content), links, readOnly(name)})
		return nil
	})
	resolve(tree.Notes)
	return tree, err
}
func (s *Store) Read(name string) (Document, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if err := s.check(name); err != nil {
		return Document{}, err
	}
	info, err := s.Root.Stat(name)
	if err != nil {
		return Document{}, err
	}
	if info.Size() > MaxBytes {
		return Document{}, ErrPath
	}
	data, err := s.Root.ReadFile(name)
	if err != nil {
		return Document{}, err
	}
	if !utf8.Valid(data) {
		return Document{}, ErrPath
	}
	return Document{string(data), version(data)}, nil
}
func (s *Store) Write(name, content, expected string, create bool) (Document, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.check(name); err != nil {
		return Document{}, err
	}
	if readOnly(name) {
		return Document{}, ErrReadOnly
	}
	if len(content) > MaxBytes {
		return Document{}, ErrPath
	}
	dir := path.Dir(name)
	mode := fs.FileMode(0644)
	if create {
		if err := s.Root.MkdirAll(dir, 0755); err != nil {
			return Document{}, err
		}
	} else {
		info, err := s.Root.Stat(name)
		if err != nil {
			return Document{}, err
		}
		mode = info.Mode().Perm()
	}
	var token [12]byte
	if _, err := rand.Read(token[:]); err != nil {
		return Document{}, err
	}
	tmp := path.Join(dir, ".yoyowiki-"+hex.EncodeToString(token[:]))
	f, err := s.Root.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode)
	if err != nil {
		return Document{}, err
	}
	defer s.Root.Remove(tmp)
	_, err = f.WriteString(content)
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return Document{}, err
	}
	if create {
		err = s.Root.Link(tmp, name)
	} else {
		current, readErr := s.Root.ReadFile(name)
		if readErr != nil {
			return Document{}, readErr
		}
		if expected == "" || version(current) != expected {
			return Document{}, ErrConflict
		}
		err = s.Root.Rename(tmp, name)
	}
	if err != nil {
		return Document{}, err
	}
	return Document{content, version([]byte(content))}, nil
}
