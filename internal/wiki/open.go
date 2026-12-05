package wiki

import (
	"embed"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
)

//go:embed starter starter/.gitignore
var starter embed.FS

// OpenVault opens an existing library as-is. Publish a new starter directory only
// after all of its files are ready, including when two processes start together.
func OpenVault(dir string) (*os.Root, error) {
	root, err := os.OpenRoot(dir)
	if !errors.Is(err, fs.ErrNotExist) {
		return root, err
	}
	parent := filepath.Dir(dir)
	if err := os.MkdirAll(parent, 0755); err != nil {
		return nil, err
	}
	stage, err := os.MkdirTemp(parent, ".aster-init-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(stage)
	files, err := fs.Sub(starter, "starter")
	if err != nil {
		return nil, err
	}
	if err := os.CopyFS(stage, files); err != nil {
		return nil, err
	}
	if err := os.Mkdir(filepath.Join(stage, "raw"), 0755); err != nil {
		return nil, err
	}
	if err := os.Rename(stage, dir); err != nil {
		if winner, openErr := os.OpenRoot(dir); openErr == nil {
			return winner, nil
		}
		return nil, err
	}
	return os.OpenRoot(dir)
}
