package library

import (
	"fmt"
	"strings"
	"testing"

	"github.com/codevector-2003/filiation/internal/text/pdftest"
)

// page is a page of ordinary prose that names its own number, so a test can
// tell which page it was given.
func page(n int) string {
	return fmt.Sprintf("This is page %d of a paper about the reproducibility of psychological science.\n"+
		"It runs over enough lines that its text layer reads as ordinary prose to the check\n"+
		"that tells text from a scan, and it says which page it is so that a reader can tell.", n)
}

// An assistant reads a paper's text in steps: from the page a passage was on,
// a few pages at a time, within a size allowance, until there is no next page.
func TestReadGivesAPapersPagesInSteps(t *testing.T) {
	t.Parallel()
	l, _, works := openFetchTest(t)
	ctx := t.Context()
	putPDF(t, l, works["A"].FilID, "paper.pdf", pdftest.Make(page(1), page(2), page(3), page(4)))
	putPDF(t, l, works["B"].FilID, "scan.pdf", pdftest.Make("", "", ""))
	if _, err := l.ExtractText(ctx, ExtractOptions{}); err != nil {
		t.Fatal(err)
	}
	a := works["A"].FilID

	pages := func(r Reading) []int {
		var n []int
		for _, p := range r.Pages {
			n = append(n, p.Page)
		}
		return n
	}

	r, err := l.Read(ctx, a, ReadOptions{From: 1, Pages: 2})
	if err != nil {
		t.Fatal(err)
	}
	if fmt.Sprint(pages(r)) != "[1 2]" || r.Next != 3 || r.Text == nil || r.Text.Pages != 4 || r.Text.File == "" {
		t.Fatalf("pages 1–2 = %v, next %d, text %+v", pages(r), r.Next, r.Text)
	}
	if !strings.Contains(r.Pages[1].Text, "This is page 2 of a paper") {
		t.Errorf("page 2 = %q", r.Pages[1].Text)
	}

	// The last pages: nothing after them.
	if r, _ := l.Read(ctx, a, ReadOptions{From: 3, Pages: 10}); fmt.Sprint(pages(r)) != "[3 4]" || r.Next != 0 {
		t.Errorf("from 3 = %v, next %d; want [3 4] and no next page", pages(r), r.Next)
	}

	// The allowance stops before a page that would pass it.
	one := len(r.Pages[0].Text)
	if r, _ := l.Read(ctx, a, ReadOptions{From: 1, Pages: 4, MaxChars: one + 10}); fmt.Sprint(pages(r)) != "[1]" || r.Next != 2 || r.Pages[0].Cut {
		t.Errorf("within %d characters = %v, next %d; want page 1 whole, then 2", one+10, pages(r), r.Next)
	}

	// A page longer than the whole allowance comes cut, at a word.
	r, _ = l.Read(ctx, a, ReadOptions{From: 2, Pages: 4, MaxChars: 40})
	if fmt.Sprint(pages(r)) != "[2]" || !r.Pages[0].Cut || r.Next != 3 ||
		len(r.Pages[0].Text) > 44 || !strings.HasSuffix(r.Pages[0].Text, " …") {
		t.Errorf("cut page = %+v, next %d", r.Pages, r.Next)
	}

	// Past the last page: no pages, and the text still says how many there are.
	if r, err := l.Read(ctx, a, ReadOptions{From: 9}); err != nil || len(r.Pages) != 0 || r.Text.Pages != 4 {
		t.Errorf("from 9 = %+v, %v", r, err)
	}

	// A scan has no text, and says so.
	if r, err := l.Read(ctx, works["B"].FilID, ReadOptions{}); err != nil || len(r.Pages) != 0 || r.Text == nil || r.Text.Status == "ok" {
		t.Errorf("scan = %+v, %v", r, err)
	}
	// A paper whose PDF was never read has no text at all.
	if r, err := l.Read(ctx, works["C"].FilID, ReadOptions{}); err != nil || r.Text != nil || len(r.Pages) != 0 {
		t.Errorf("unread = %+v, %v", r, err)
	}
}

func TestCutAtWordNeverSplitsACharacter(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		in   string
		n    int
		want string
	}{
		{"short", 10, "short"},
		{"one two three four", 12, "one two …"},
		{"ééééé", 3, "é …"}, // no space to cut at: never half a character
	} {
		if got := cutAtWord(tc.in, tc.n); got != tc.want {
			t.Errorf("cutAtWord(%q, %d) = %q, want %q", tc.in, tc.n, got, tc.want)
		}
	}
}
