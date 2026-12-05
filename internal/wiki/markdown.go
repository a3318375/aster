package wiki

import (
	"bytes"
	"path"
	"regexp"
	"strings"

	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/extension"
	"github.com/yuin/goldmark/parser"
	"github.com/yuin/goldmark/text"
	"github.com/yuin/goldmark/util"
)

// GFM tables escape the alias separator: [[page\|label]].
var wikiLinkPattern = regexp.MustCompile(`^\[\[([^\[\]\n|]+?)(?:\\?\|[^\[\]\n]+)?\]\]`)
var linkKind = ast.NewNodeKind("WikiLink")

type wikiLink struct {
	ast.BaseInline
	target string
}

func (*wikiLink) Kind() ast.NodeKind              { return linkKind }
func (n *wikiLink) Dump(source []byte, level int) { ast.DumpHelper(n, source, level, nil, nil) }

type linkParser struct{}

func (linkParser) Trigger() []byte { return []byte{'['} }
func (linkParser) Parse(_ ast.Node, reader text.Reader, _ parser.Context) ast.Node {
	line, _ := reader.PeekLine()
	if !bytes.HasPrefix(line, []byte("[[")) {
		return nil
	}
	match := wikiLinkPattern.FindSubmatch(line)
	if match == nil {
		return nil
	}
	reader.Advance(len(match[0]))
	return &wikiLink{target: strings.TrimSpace(string(match[1]))}
}

var markdown = goldmark.New(goldmark.WithExtensions(extension.Table), goldmark.WithParserOptions(parser.WithInlineParsers(util.Prioritized(linkParser{}, 100))))

// Extract links from the Markdown syntax tree so code examples never become graph edges.
func describe(name string, content []byte) (string, []Link) {
	doc := markdown.Parser().Parse(text.NewReader(content))
	title := ""
	links := []Link{}
	seen := map[string]bool{}
	_ = ast.Walk(doc, func(node ast.Node, entering bool) (ast.WalkStatus, error) {
		if !entering {
			return ast.WalkContinue, nil
		}
		switch n := node.(type) {
		case *ast.Heading:
			if n.Level == 1 && title == "" {
				title = string(n.Text(content))
			}
		case *ast.Link, *ast.Image:
			return ast.WalkSkipChildren, nil
		case *wikiLink:
			if n.target != "" && !seen[n.target] {
				links = append(links, Link{Target: n.target})
				seen[n.target] = true
			}
		}
		return ast.WalkContinue, nil
	})
	if title == "" {
		title = strings.TrimSuffix(path.Base(name), path.Ext(name))
	}
	return title, links
}

func resolve(notes []Note) {
	byPath := map[string]string{}
	byName := map[string][]string{}
	for _, n := range notes {
		stem := strings.TrimSuffix(n.Path, path.Ext(n.Path))
		byPath[stem] = n.Path
		base := path.Base(stem)
		byName[base] = append(byName[base], n.Path)
		if n.Title != base {
			byName[n.Title] = append(byName[n.Title], n.Path)
		}
	}
	for _, n := range notes {
		for i, link := range n.Links {
			target, _, _ := strings.Cut(link.Target, "#")
			target = strings.TrimSuffix(target, ".md")
			switch {
			case target == "":
				n.Links[i].Path = n.Path
			case byPath[target] != "":
				n.Links[i].Path = byPath[target]
			case byPath[path.Join(path.Dir(n.Path), target)] != "":
				n.Links[i].Path = byPath[path.Join(path.Dir(n.Path), target)]
			case len(byName[target]) == 1:
				n.Links[i].Path = byName[target][0]
			}
		}
	}
}
