# Haloscope

Finished work, made with AEXION. This repository feeds [braek.ai/haloscope](https://braek.ai/haloscope). Each folder in `signals/` is one piece of work, a **signal**. It records what the maker asked for, the AEXION edition that ran it and whether anyone edited the output.

A haloscope is the instrument physicists built to hunt for the particle AEXION is named after. It listens for a faint signal in the noise. This one listens for finished work.

## Send a signal

There are two ways. Either way, a person on the BRAEK team reads it before it goes up, and it carries your name.

**Privately, by email.** Send support@braek.ai the work or a link to it, one line on what you asked AEXION, and a screenshot. Nothing is public until we have reviewed it with you. Use this for anything that came from your day job.

**As a pull request.** A pull request is public the moment you open it, so only send work that is already fine for anyone to see.

1. Fork this repository.
2. Add one folder: `signals/community/YYYY-MM-DD-short-name/`. Use today's date, then a few lower-case words joined by hyphens.
3. Put `signal.json` in it (fields below), plus `cover.png`, `cover.jpg` or `cover.webp`. Add up to four pages of the work as `preview-1` to `preview-4`.
4. Run `node scripts/validate.mjs`. It needs Node 20 or later and nothing else, and it prints the next free number.
5. Open the pull request. A check runs, then we review it. Once it is merged, it shows on braek.ai/haloscope within the hour.

## What makes a good signal

- **Finished work:** a cited report, a book, a deck, code that runs, an analysis, an image, or an agent that does a job.
- **Made with AEXION:** AEXION Cloud, AEXION On-Prem or AEXION-CLI.
- **The brief in your words:** what you asked AEXION to do. Describe the kind of job; leave out anything confidential.
- **A real cover:** a page or screen of the work itself.

A signal must not contain personal, patient or client data, anything confidential, or anyone else's copyrighted text or images. If the real job was confidential, run it again on public or synthetic material and send that version.

## signal.json

```json
{
  "$schema": "../../../schema/signal.schema.json",
  "number": 2,
  "title": "A cited brief on state privacy laws",
  "type": "report",
  "summary": "State privacy laws compared for a small clinic, with every claim cited.",
  "brief": "Compare the state privacy laws a small clinic in Ohio has to follow, and cite each one.",
  "edition": "cloud",
  "feature": "deep-search",
  "size": "42 sources",
  "edited": false,
  "made": "2026-11-20",
  "maker": { "name": "Your name", "role": "Practice manager", "sector": "healthcare" },
  "link": { "url": "https://example.com/brief.pdf", "label": "Read the brief" },
  "alt": { "cover": "The first page of the brief, with a table of states" },
  "terms": "haloscope-terms-v1"
}
```

| Field | What goes in it |
| --- | --- |
| `number` | The next free number; `node scripts/validate.mjs` prints it. A signal keeps its number for good. |
| `title` | 3 to 80 characters. |
| `type` | `report`, `book`, `deck`, `code`, `analysis`, `image` or `agent`. |
| `summary` | 10 to 200 characters: what it is and who it is for. |
| `brief` | 3 to 600 characters: what you asked AEXION to do. |
| `edition` | `cloud`, `on-prem` or `cli`. |
| `feature` | `cited-chat`, `knowledge-bases`, `deep-search`, `books`, `slides`, `image-generation`, `code-interpreter` or `agent-mode`; `cli-agent` goes with `cli`. |
| `size` | Optional. One fact, up to 24 characters: `187 pages`, `42 sources`, `12 slides`. |
| `edited` | `true` if you changed what AEXION handed back, `false` if you did not. |
| `model` | Optional. `local` or `hosted`. |
| `made` | The date AEXION made it, `YYYY-MM-DD`. |
| `maker` | `name` (required), and optionally `role`, `organization`, `sector` and `url` (https). Sectors: `healthcare`, `legal`, `finance`, `government`, `education`, `research`, `software`, `small-business`, `other`. |
| `link` | Optional. Where people can see the full work: `url` (https) and an optional `label`. |
| `download` | Optional. A direct download of the full work, such as the PDF of a report: `url` (https, up to 300 characters) and an optional `label` (2 to 40 characters). |
| `alt` | One line describing each image, keyed `cover`, `preview-1` and so on. |
| `terms` | `haloscope-terms-v1`, which records that you accept [TERMS.md](TERMS.md). |

**Images:** PNG, JPEG or WebP, up to 3 MB each.
- The cover is landscape, between 5:4 and 2:1 (16:10 or 16:9 is best), and at least 1200 px wide.
- Preview pages are at least 800 px on the long side.
- We re-encode every image and drop its metadata.

**Text:**
- Each field is one line of plain characters.
- No links, email addresses or phone numbers in the text; links go in `link` and `maker.url`.
- No claims about compliance, certification, data retention, or guarantees, in any field, your name and job title included.
- Write AEXION in capitals.
- Sign as yourself: a community signal's maker is not named or organised as BRAEK or AEXION.

## After it goes up

- **To change it,** open a pull request that edits your folder. Its number stays the same.
- **To take it down,** email support@braek.ai with its number. We take it off braek.ai and stop using it in new posts. Copies in this repository's history, or that others made, can remain.

## Terms and licence

Sending a signal means you accept [TERMS.md](TERMS.md). The code here is MIT. The signals are not open-licensed: see [LICENSE](LICENSE).

## For maintainers

**Reviewing:**
- Every pull request needs a maintainer's review (`.github/CODEOWNERS`).
- Work through the checklist in the pull request template, view every image at full size, and merge with squash.

**Publishing:**
- A merge to `main` publishes. The Publish workflow checks every signal again, re-encodes the images, and deploys `feed.json` and `media/` to GitHub Pages.
- braek.ai serves the feed from `/haloscope-data/` and caches it for five minutes.
- A signal that fails the rules stops the build, and the live feed stays as it was.

**Letting a team member send team signals:**
- Add their GitHub login to `.github/TEAM_AUTHORS`. They fork and open a pull request as above, with the folder in `signals/team/`; a maintainer still reviews and merges it.
- braek.ai shows a team signal under the community until the site lists its number (`website/src/features/haloscope/seed.ts` in braek-ai/BRAEK, `TEAM_SIGNALS` and `SEED_FEED`) and that change is deployed. Deploy it soon after the merge.

**Featuring a team signal:** set `"featured": true` on it, and `false` on the one it replaces.

**Renaming a signal folder:** the check sees a rename as a new signal. Give the renamed folder the next free number, and add the old number to `retired.json` in the same pull request.

**Takedown:**
- Delete the folder, add its number to `retired.json`, and merge.
- If a pull request held something confidential, close it without quoting it, and ask GitHub Support to remove the pull request's refs.

**Taking the whole feed off braek.ai:** unpublish GitHub Pages (Settings → Pages). The page then shows only the team signals bundled with the site.

**Monitoring:** the Watch workflow checks the feed every hour. Once the page is live, set the repository variable `SITE_FEED_URL` to `https://braek.ai/haloscope-data/feed.json`.

**Fork workflows:** never click "Approve and run" on a pull request from a fork. The signal check runs without approval, on `pull_request_target`; a fork's own workflow could post a look-alike check.

**Changing the rules:** before adding a type, feature or sector to `scripts/lib/rules.mjs`, add it to the site's parser (`website/src/features/haloscope/signals.ts` in braek-ai/BRAEK) and deploy that change. Until it is live, the site drops those signals.

**New terms version:** add it to the end of `TERMS_VERSIONS`. Published signals keep the version they were sent with, and new signals must carry the newest.
