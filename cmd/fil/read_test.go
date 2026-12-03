package main

import (
	"maps"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/codevector-2003/filiation/internal/text/pdftest"
)

// fil read prints a paper's own text: the whole of it, or the pages asked for,
// saying how to read on.
func TestRead(t *testing.T) {
	h := newHarness(t, maps.Clone(peerj))
	if code, _, errOut := h.run(false, "", "add", "10.7717/peerj.4375"); code != exitOK {
		t.Fatalf("add: exit %d\n%s", code, errOut)
	}
	if code, _, errOut := h.run(false, "", "read", "10.7717/peerj.4375"); code == exitOK || !strings.Contains(errOut, "fil fetch") {
		t.Errorf("read with no PDF: exit %d\n%s", code, errOut)
	}

	prose := func(what string) string {
		return "The " + what + " section of the paper sets out, over several ordinary lines,\n" +
			"how the sample of articles was drawn and how each one was checked for an open copy,\n" +
			"so that its text layer reads as prose to the check that tells text from a scan."
	}
	file := filepath.Join(t.TempDir(), "oa.pdf")
	os.WriteFile(file, pdftest.Make(seedPageText(seedTitle), prose("methods"), prose("results")), 0o644)
	if code, out, errOut := h.run(false, "", "import", file); code != exitOK {
		t.Fatalf("import: exit %d\n%s\n%s", code, out, errOut)
	}

	code, out, errOut := h.run(false, "", "read", "10.7717/peerj.4375")
	for _, want := range []string{"The state of OA", "── page 1 of 3 ──", "at least 28 percent", "── page 3 of 3 ──", "The results section"} {
		if !strings.Contains(out, want) {
			t.Errorf("read lacks %q:\n%s", want, out)
		}
	}
	if code != exitOK || errOut != "" {
		t.Errorf("read: exit %d\n%s", code, errOut)
	}

	code, out, errOut = h.run(false, "", "read", "10.7717/peerj.4375", "--page", "2", "--pages", "1")
	if code != exitOK || !strings.Contains(out, "── page 2 of 3 ──") || strings.Contains(out, "page 1 of 3") ||
		strings.Contains(out, "The results section") || !strings.Contains(errOut, "--page 3 prints more") {
		t.Errorf("read --page 2 --pages 1: exit %d\n%s\n%s", code, out, errOut)
	}

	if code, _, errOut := h.run(false, "", "read", "10.7717/peerj.4375", "--page", "9"); code == exitOK || !strings.Contains(errOut, "past the last page") {
		t.Errorf("read --page 9: exit %d\n%s", code, errOut)
	}
}
