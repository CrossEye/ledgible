The budget console
==================

The budget console keeps the budget website up to date. After each step in
the budget's approval (a new version of the budget, a meeting, a vote),
someone answers a few questions here. The console writes the site's text
from the answers, checks the figures, and, once the update is approved,
publishes it.

Most updates take a few minutes. Nothing reaches the public site until it has
been approved, except a one-line banner, which can be posted at once.



Who does what {#roles}
-------------

Choose your name under **Who are you?** at the top of the page. In the
practice version anyone can choose any name; in the hosted version your name
will come from your sign-in.

[[roles]]

No one approves their own update.



The year's calendar {#calendar}
-------------------

Most of each budget year is known before it starts. At the start of the
year, **This year's calendar** offers to set it up:

[[calendar]]

Choose **Set up the year**, and the usual items become announcements under
"What happens next", in the next update. Steps needed only if a vote fails
stay in the calendar, ready to announce if they are needed.

Then, for each item:

  - **Add details** (or **Announce**) when its date, time or place is set.
    The form starts with what is already known; change what is new, add the
    legal notice or agenda, and save. The new announcement replaces the old
    one on the site.
  - **It happened: record it** when it happens. The form starts with the
    right kind of step and today's date.

An item is marked done once its step is recorded.



Recording a step {#record}
----------------

On the home page, under **Record an event**, choose what happened. The date
starts as today; change it if you are entering something from an earlier
day. Answer the questions; questions that do not apply to your answers stay
hidden. As you type, the console checks your answers and lists anything it
cannot accept (in red) or that you should look at again (in yellow). Then
choose **Save**.

A saved step is not yet on the site. It waits under **Updates to the
published site** until it is sent for approval and approved.

The ? beside a heading or question gives a short answer; this page has the
rest.


[[types]]


### Spreadsheets ### {#spreadsheet}

Export the budget from the accounting system as Excel (.xlsx) or CSV. The
console looks for a column of account numbers[[account-example]], a
description, and an amount, and shows what it found. If it chose the wrong
column (for example, last year's amounts instead of this version's), change
it. It remembers your choice for files laid out the same way.

It then checks the file:

  - every amount can be read, and no account appears twice;
  - the accounts add up to the file's own total row, if it has one;
  - they add up to **the total you expect**, if you give one (from the
    printed budget). Giving it catches a wrong file or a missing row before
    anything is saved.

It also lists the accounts that are new, removed or changed since the
previous version, so you can see the change before you save.


### Transcribed tables ### {#tables}

A table from a document (a levy sheet, a summary from the budget book) can
be added as it is printed. Upload it in the site's table format, or as a
spreadsheet whose first row has the headings, each column of figures marked
with its kind in brackets: `2026-27 Proposed [proposed]`. The kinds are
actual, current, proposed, change, percent and count. A row labeled Total is
the total.

The console checks that every subtotal and total adds up. A printed table
that does not add up is kept as printed: say why in a note on the table or
in the checks ledger, never by changing a figure. Once approved, the table
appears on the site from the date given; a new upload with the same id
replaces it.


### Documents ### {#documents}

Every kind of step can cite documents: minutes, legal notices, results, the
budget itself. Give each a title (such as "Minutes, regular meeting of
February 12") and its web address, or upload the file. A document already
cited this year can be chosen from the list under the document rows instead
of typed again. Readers see the documents beside the step, and the site's
Documents page lists them all.

A document that belongs to no step (a presentation, say) can be added on its
own, and tied to a version of the budget if it belongs to one. It goes
through approval like a step.

Record a step on the night it happens, without waiting for its documents:
minutes usually appear a few days later. When they do, choose **Edit this
step** beside it, add them, and save.



Checks and warnings {#checks}
-------------------

  - **Problems** (red) must be fixed before saving: a missing answer, counts
    that contradict the result, a spreadsheet that does not add up to the
    total you expect.
  - **Warnings** (yellow) are things to look at, not necessarily mistakes.
    You can save with a warning; the approver sees it too.



The banner {#banner}
----------

After saving a step that changes something residents care about (a vote, a
new amount), the console offers to post a banner: one sentence at the top of
every page. It is posted at once, without approval, so the site never looks
out of date while an update waits. Its wording comes only from the console;
it cannot be edited.

The next approved update removes it. **Remove the banner** takes it down
sooner.



Updates and approval {#updates}
--------------------

Recorded steps collect under **Updates to the published site**.

  1. **Send for approval.** Someone who may prepare updates checks the steps
     (and the preview of the site with them), adds a note for the approver
     if needed, and chooses **Send for approval**. Only one update waits at
     a time.
  2. **Approve and publish.** Someone other than the person who sent it
     reads the steps and the preview, then chooses **Approve and publish**.
     When the approval rule is met, the site is rebuilt from approved steps
     only, and a copy of it as published that day is kept.
  3. **Or send it back** with a comment saying what needs to change. The
     steps return to the draft, where they can be corrected or reworded, and
     sent again.


### The approval rule ### {#emergency}

[[approval]]

The console shows who may approve an update, and an approval made under an
alternative (when the usual approver is away, say) is noted on the record.


### Editing the wording ### {#wording}

A step's sentence can be rewritten while it is in the draft (before it is
sent for approval). Keep the facts; change only the wording. The console
keeps the generated sentence, shows it to the approver, and flags any figure
in the new wording that is not in the recorded answers. **Use the generated
wording** puts it back.



Correcting a step {#correct}
-----------------

  - **Not yet sent for approval:** choose **Edit this step** beside it,
    change what was wrong, and save. The step is changed in place, and its
    earlier answers are kept with it.
  - **Sent for approval:** the approver sends the update back (with a
    comment saying what is wrong); then correct it as above.
  - **Already published:** open **Published steps** under Updates, choose
    **Correct this step**, and save. The correction is a new step. It goes
    through approval like any other, and once approved it takes the place of
    the published step. The site does not change until then.

For a new version of the budget, choose a new spreadsheet only if the
figures were wrong; otherwise the figures saved with the step are kept.



The site {#site}
--------

  - **Preview the site with these changes** shows the site with everything
    recorded, approved or not. Only you see it.
  - **See the published site** shows what the public sees.
  - A copy of the site is kept each time an update is published.

In this practice version the "published" site is on this computer only.



The demo {#demo}
--------

The demo version of the console has a **Today** date beside **Who are
you?**. Set it to the date on each card of the demo page. New steps start on
that date, steps and approvals are stamped with it, and the site shows "What
happens next" as of that day.
