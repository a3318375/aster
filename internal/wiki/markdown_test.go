package wiki

import "testing"

func TestTableWikiLink(t *testing.T) {
	content := "# 引用\n\n| 文章 | 示例 |\n| --- | --- |\n| **[[wiki/文章#小节\\|别名]]** | `[[不计入]]` |\n\n[[wiki/文章#小节|正文里的别名]]\n"
	_, links := describe("wiki/引用.md", []byte(content))
	notes := []Note{{Path: "wiki/引用.md", Links: links}, {Path: "wiki/文章.md", Title: "文章"}}
	resolve(notes)
	if len(links) != 1 || links[0] != (Link{Target: "wiki/文章#小节", Path: "wiki/文章.md"}) {
		t.Fatalf("expected one resolved reference from the table and body, got %+v", links)
	}
}
