package library

import (
	"context"
	"fmt"
	"strings"
	"unicode"

	"github.com/codevector-2003/filiation/internal/model"
)

// ReadOptions says which pages of a paper to read.
type ReadOptions struct {
	From     int // the first page, from 1; 0 is 1
	Pages    int // most pages; 0 is one
	MaxChars int // most characters in all; 0 is no limit. The first page always comes, cut if need be
}

// PageOfText is one page of a paper's text, as fil read it.
type PageOfText struct {
	Page int
	Text string
	Cut  bool // the page was longer than MaxChars, and this is its start
}

// Reading is a run of a paper's pages: its own words, for an assistant or a
// reader that needs more than a search passage.
type Reading struct {
	Work  model.Work
	Text  *PaperText   // what reading its PDF gave; nil when it was never read
	Pages []PageOfText // empty unless Text.Status is ok and From is a page it has
	Next  int          // the page to read next; 0 after its last page
}

// Read returns pages of a paper's text, in order, from From, up to Pages
// pages and MaxChars characters. A paper whose PDF was never read, or gave
// no text, comes back with no pages and Text saying why.
func (l *Library) Read(ctx context.Context, input string, o ReadOptions) (Reading, error) {
	w, err := l.Find(ctx, input)
	if err != nil {
		return Reading{}, err
	}
	r := Reading{Work: w}
	t, ok, err := l.db.TextOf(ctx, w.FilID)
	if err != nil || !ok {
		return r, err
	}
	file := ""
	if l.files != nil {
		file = l.files.Abs(t.Path)
	}
	r.Text = &PaperText{Status: t.Status, Reason: t.Reason, Pages: t.Pages, File: file}
	if t.Status != "ok" {
		return r, nil
	}
	from, count := max(o.From, 1), max(o.Pages, 1)
	used := 0
	for n := from; n <= t.Pages && n < from+count; n++ {
		s, err := l.db.PageText(ctx, w.FilID, n)
		if err != nil {
			return Reading{}, err
		}
		s = strings.TrimSpace(s)
		if o.MaxChars > 0 && used+len(s) > o.MaxChars {
			if len(r.Pages) > 0 {
				r.Next = n
				return r, nil
			}
			// One page longer than the whole allowance: its start, cut at a word.
			r.Pages = append(r.Pages, PageOfText{Page: n, Text: cutAtWord(s, o.MaxChars), Cut: true})
			if n < t.Pages {
				r.Next = n + 1
			}
			return r, nil
		}
		used += len(s)
		r.Pages = append(r.Pages, PageOfText{Page: n, Text: s})
	}
	if last := from + len(r.Pages); len(r.Pages) > 0 && last <= t.Pages {
		r.Next = last
	}
	return r, nil
}

// PageSpan names the pages read, out of all of them: "Page 3 of 135", or
// "Pages 3 to 7 of 135".
func PageSpan(pages []PageOfText, of int) string {
	if len(pages) == 0 {
		return ""
	}
	first, last := pages[0].Page, pages[len(pages)-1].Page
	if first == last {
		return fmt.Sprintf("Page %d of %d", first, of)
	}
	return fmt.Sprintf("Pages %d to %d of %d", first, last, of)
}

// cutAtWord is the start of s, at most n bytes, ending at a space where there
// is one and never inside a character.
func cutAtWord(s string, n int) string {
	if len(s) <= n {
		return s
	}
	for n > 0 && !isRuneStart(s[n]) {
		n--
	}
	cut := s[:n]
	if i := strings.LastIndexFunc(cut, unicode.IsSpace); i > n/2 {
		cut = cut[:i]
	}
	return strings.TrimSpace(cut) + " …"
}

func isRuneStart(b byte) bool { return b&0xC0 != 0x80 }
