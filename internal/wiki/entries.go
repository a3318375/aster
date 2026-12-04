package wiki

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"path"
	"time"
)

var ErrProtected = errors.New("知识库根目录受到保护")
var ErrEntryChanged = errors.New("确认期间内容已发生变化，请关闭后重新选择删除。")

func (s *Store) CreateFolder(name string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !visiblePath(name) {
		return ErrPath
	}
	if readOnly(name) {
		return ErrReadOnly
	}
	parent := path.Dir(name)
	if parent != "." {
		if err := s.checkComponents(parent, true); err != nil {
			return err
		}
		// An empty vault can start with its first wiki folder.
		if parent == "wiki" {
			if err := s.Root.Mkdir(parent, 0755); err != nil && !errors.Is(err, fs.ErrExist) {
				return err
			}
		}
	}
	return s.Root.Mkdir(name, 0755)
}

type Removal struct {
	Files   int    `json:"files"`
	Folders int    `json:"folders"`
	Version string `json:"version"`
}

func (s *Store) removal(name, kind string) (Removal, error) {
	var result Removal
	directory := kind == "folder"
	if !directory && (kind != "note" || !valid(name)) {
		return result, ErrPath
	}
	if readOnly(name) {
		return result, ErrReadOnly
	}
	if name == "wiki" {
		return result, ErrProtected
	}
	if err := s.checkComponents(name, directory); err != nil {
		return result, err
	}
	// WalkDir visits links themselves. A directory move never follows their targets.
	hash := sha256.New()
	err := fs.WalkDir(s.Root.FS(), name, func(entry string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		fmt.Fprintf(hash, "%s\x00%d/%d/%d\n", entry, info.Mode(), info.Size(), info.ModTime().UnixNano())
		if d.IsDir() {
			if entry != name {
				result.Folders++
			}
		} else {
			result.Files++
		}
		return nil
	})
	result.Version = hex.EncodeToString(hash.Sum(nil))
	return result, err
}

func (s *Store) PreviewRemoval(name, kind string) (Removal, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.removal(name, kind)
}

func (s *Store) Trash(name, kind, expected string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	info, err := s.removal(name, kind)
	if err != nil {
		return err
	}
	if expected != info.Version {
		return ErrEntryChanged
	}
	if err := s.Root.Mkdir(".trash", 0700); err != nil && !errors.Is(err, fs.ErrExist) {
		return err
	}
	dir, err := s.Root.Lstat(".trash")
	if err != nil {
		return err
	}
	if !dir.IsDir() {
		return ErrPath
	}
	var token [12]byte
	if _, err := rand.Read(token[:]); err != nil {
		return err
	}
	batch := path.Join(".trash", time.Now().Format("20060102-150405")+"-"+hex.EncodeToString(token[:]))
	if err := s.Root.Mkdir(batch, 0700); err != nil {
		return err
	}
	dest := path.Join(batch, name)
	if err := s.Root.MkdirAll(path.Dir(dest), 0700); err != nil {
		return err
	}
	return s.Root.Rename(name, dest)
}
