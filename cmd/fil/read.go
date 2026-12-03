package main

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/spf13/cobra"

	"github.com/codevector-2003/filiation/internal/library"
)

func (a *app) readCommand() *cobra.Command {
	var opts library.ReadOptions
	cmd := &cobra.Command{
		Use:   "read <paper>",
		Short: "Print a paper's full text, page by page",
		Long: "Print a paper's full text, page by page, as fil read it from its PDF. The whole\n" +
			"paper by default; --page and --pages print part of it, such as the page a search\n" +
			"passage is on. A paper with no text says why.",
		Example: "  fil read F7K2M9QXA\n  fil read 10.7717/peerj.4375 --page 4 --pages 2\n  fil read F7K2M9QXA > paper.txt",
		Args: func(cmd *cobra.Command, args []string) error {
			if len(args) == 0 {
				return usageError{cmd: cmd, err: errors.New("read needs a paper")}
			}
			return nil
		},
		RunE: func(cmd *cobra.Command, args []string) error {
			return a.read(cmd.Context(), strings.Join(args, " "), opts)
		},
	}
	cmd.Flags().IntVar(&opts.From, "page", 1, "the first page to print, from 1")
	cmd.Flags().IntVar(&opts.Pages, "pages", 0, "how many pages to print (default: to the end)")
	return cmd
}

func (a *app) read(ctx context.Context, input string, opts library.ReadOptions) error {
	if opts.From < 1 {
		return fmt.Errorf("--page counts from 1")
	}
	lib, err := a.openExisting(ctx)
	if err != nil {
		return err
	}
	defer lib.Close()
	if opts.Pages <= 0 {
		opts.Pages = 1 << 30 // to the end
	}
	r, err := lib.Read(ctx, input, opts)
	if err != nil {
		return a.explainFind(err)
	}
	switch {
	case r.Text == nil:
		return fmt.Errorf("fil has no text for %s: its PDF is not in the library or has not been read; "+
			"fil show says which, and fil fetch gets an open-access PDF", headline(r.Work))
	case r.Text.Status != "ok":
		why := r.Text.Status
		if r.Text.Reason != "" {
			why += ": " + r.Text.Reason
		}
		return fmt.Errorf("the PDF of %s gave no text to read (%s)", headline(r.Work), why)
	case len(r.Pages) == 0:
		return fmt.Errorf("page %d is past the last page of %s, %d", opts.From, headline(r.Work), r.Text.Pages)
	}
	w := a.stdout
	fmt.Fprintln(w, headline(r.Work))
	for _, p := range r.Pages {
		fmt.Fprintf(w, "\n── page %d of %d ──\n\n%s\n", p.Page, r.Text.Pages, p.Text)
	}
	if r.Next != 0 {
		fmt.Fprintf(a.stderr, "\n%s. fil read %s --page %d prints more.\n",
			library.PageSpan(r.Pages, r.Text.Pages), r.Work.FilID, r.Next)
	}
	return nil
}
