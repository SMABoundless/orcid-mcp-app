# ORCID MCP App

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25471509.svg)](https://doi.org/10.5281/zenodo.25471509)

An MCP server for [ORCID](https://orcid.org/), the registry that gives each researcher a persistent identifier and a record they control, with interactive views for hosts that support [MCP Apps](https://modelcontextprotocol.io).

It answers "who works on this" as well as "who is this person". Beyond looking people up and reading their records, it finds experts on a topic through the titles of their works, screens and ranks them (with OpenAlex, optionally), snowballs to their coauthors, checks reviewers for conflicts of interest, builds balanced review panels, and collects the experts' works for export as RIS or BibTeX, or the people as CSV. Every tool's result opens in an interactive view: shortlists with bars by year, a coauthor network to snowball from, conflict evidence, a panel's mix and gaps, and collections with export buttons.

This is an unofficial app. It is not affiliated with or endorsed by ORCID. It reads ORCID's Public API, which serves what people have chosen to make public.

## What ORCID is good for, and what it is not

- **Telling people apart.** An ORCID iD is the same whatever the spelling of a name, and a record lists the organisations a person has belonged to, so namesakes can be separated.
- **A career, with dates.** Employment, education, qualifications, invited positions, distinctions, memberships and service, each with organisation, role and dates, and who added the entry: the person, or the organisation itself.
- **Links to other identifiers**: Scopus Author ID, ResearcherID, ISNI and others, and the person's own links.
- **Works, funding and peer reviews** as the person, or a service acting for them (Crossref, DataCite, Scopus, their university), added them.
- **Finding who works on a topic**, through the titles of people's works: about 350 times more people than the keywords people add to their records. ORCID cannot rank them by output or filter by publication year, country or department; the app reads each candidate's record for that, or asks OpenAlex.

A record shows only what its owner added and made public. Many hold a name and nothing else. Lists of works miss items and sometimes repeat one. Nothing in ORCID counts citations. An empty section means "not shown", never "none".

## Tools

| Tool | What it does |
|---|---|
| `orcid_search` | Find researchers by name, organisation, keyword or DOI, or with ORCID's own search syntax. An `affiliation` narrows any search to one organisation, by name or ROR ID |
| `orcid_find_experts` | Find researchers who work on a topic: their work titles, keywords, biography or grant titles mention it. Narrow by institution (current, past or any), grants, a journal they review for, and how recently their record changed. Screening reads the candidates' records to filter by publication years, country, department and role, and to rank by how many of their works match. Or let OpenAlex rank them by matching works in titles and abstracts, with h-index and citations, falling back to ORCID when OpenAlex is unavailable |
| `orcid_snowball` | Find the people a researcher works with: everyone who lists one of their works by DOI, or whom their works name as contributors with an iD, ranked by how many works they share, with a network of who works with whom. Keep to the researcher's works on a topic or in some years, and snowball on from anyone found |
| `orcid_read_record` | A researcher's profile: names, biography, keywords, other identifiers, links, and each section of affiliations with dates; counts of works, funding and peer reviews |
| `orcid_read_works` | A researcher's works, with contributors and abstracts where the record has them; filter by year and type, sort by date, title or type, page through them |
| `orcid_read_funding` | The grants, contracts and awards on a record, with funder, dates and grant numbers |
| `orcid_collect_works` | Collect the works of a list of people (the last list, or given iDs) into one list: by topic in the title, years and work type, with works several of them list merged, and who lists each |
| `orcid_export_ris` | Export works as RIS: the list last shown, a collection, works named by put-code, or a whole record |
| `orcid_export_bibtex` | The same as BibTeX, with keys that do not clash with ones you already use |
| `orcid_check_conflicts` | Check possible reviewers against the authors of a manuscript or grant (or a panel against applicants) for conflicts of interest: the works each pair both list and the organisations both were at in the same years, within the last few years. Reviewers default to the people last listed |
| `orcid_find_reviewers` | Suggest reviewers for a manuscript or grant: the topic's experts, ranked by OpenAlex or ORCID records, with anyone who published with an author or shared an organisation with one in recent years left out, and the evidence shown |
| `orcid_build_panel` | Pick a balanced review panel from a ranked list: at most so many from one institution or country, no two recent coauthors, a spread of countries and career stages, with alternates and the panel's gaps |
| `orcid_export_csv` | Export the people last listed (or given iDs) as a CSV spreadsheet: names, iDs, organisations, public emails, and the figures the list gave each person |

Five of the thirteen have the names of the tools in the Python [orcid-mcp-server](https://github.com/SMABoundless/orcid-mcp-server), so prompts written for it keep working. `orcid_read_funding`, `orcid_find_experts`, `orcid_snowball`, `orcid_check_conflicts`, `orcid_find_reviewers`, `orcid_build_panel`, `orcid_collect_works` and `orcid_export_csv` are new.

### What changed from the Python server

- **No credentials needed.** ORCID's Public API answers without them. A client ID and secret are optional and only raise the daily allowance.
- **A name search finds the person.** ORCID's search applies a field to one word only, so the Python server's query for "Laurel Haak" matched 1,166 people; grouped, it matches one. Names are matched in any order, across the registered name, the name the person publishes under, and their other names.
- **An organisation is a phrase, or a ROR ID.** "Northwestern University" unquoted matches every record containing "university" (8.7 million); as a phrase, 19,697. A ROR ID is exact.
- **An iD is checked before ORCID is asked.** Its last character is a checksum, so a mistyped iD is reported as mistyped. An orcid.org address, or an iD without hyphens, is accepted.
- **Works come with contributors, abstracts, and paging.** Each page of works is read in full in one further request. Where a record names no contributors, the authors are taken from the citation the record carries, when it has one.
- **Exports stand on their own.** Works can be named by put-code or a whole record exported, without listing them first. Files carry authors, volume, issue and pages where the record has them, and BibTeX keys are unique (`Haak2012Orcid`, not `orcid2012` for every work of that year).
- **A retired duplicate iD is followed** to the record ORCID points to, and the reply says so.

## The views

| View | Shown for | What you can do in it |
|---|---|---|
| Researchers | `orcid_search` | Read each person's names and organisations, copy an iD, open a person's profile or works under their card, page, see the query that was sent to ORCID |
| Experts | `orcid_find_experts` | The same cards as Researchers, with the topic, the filters as applied, and any note on how the search was read. Screened, each card adds the person's matching works, a bar for each year, their current positions and their latest matching titles, and the list says how many candidates were read and why the others were left out |
| Snowball | `orcid_snowball` | A network of the researcher and the 30 people sharing most works with them: nearer and larger for more shared works, with lines between people who share works with each other; choose a circle to snowball from that person. Below it, the same cards as Researchers, each with the works shared and how the person was found |
| Researcher | `orcid_read_record` | Its folded line names the person's main current employer (the organisation with most current posts, then the longest held). Read the profile; press the count of works or funding to open the list in place; copy the iD and other identifiers |
| Works | `orcid_read_works` | Show one type, re-sort, page, open abstracts, follow DOI and library links, tick works across pages and export them as RIS or BibTeX |
| Funding | `orcid_read_funding` | Read each item's funder, dates and grant number, and follow the link to the funder's page for it |
| Export | the two export tools | Download the file or copy its text |
| Conflicts | `orcid_check_conflicts` | Each reviewer with a possible conflict, and the evidence for each author: the shared works, linked, and each shared organisation with its years, what each person was there and the department when both name it. Below, the reviewers with nothing in common, and any record that could not be read |
| Reviewers | `orcid_find_reviewers` | The same cards as Experts for the suggested reviewers, with the authors, how the candidates were ranked, and a folded list of those left out with what they share with an author |
| Panel | `orcid_build_panel` | Each member with their place on the list, institution, country, career stage and why they were picked; the panel's mix of countries and stages, its gaps, alternates, and who was passed over and why |
| Collected works | `orcid_collect_works` | The merged works with who on the list lists each, counts by type and by person, page through them, and export the whole collection as RIS or BibTeX |
| CSV | `orcid_export_csv` | Download the spreadsheet or copy its text, with a table of its first rows |

Views arrive folded to one labelled line, so a conversation with many results stays readable; press a line to open it. Nothing is fetched in the background: a view asks ORCID for more only when you press something.

## Requirements

- Node.js 22 or later
- Nothing else. ORCID credentials are optional; see [Credentials and limits](#credentials-and-limits).

## Install

```bash
git clone https://github.com/SMABoundless/orcid-mcp-app.git
cd orcid-mcp-app
npm install
npm run build
```

That builds the latest code on `main`. For a fixed version, check out a release before `npm install`, e.g. `git checkout v0.8.3`; the [releases](https://github.com/SMABoundless/orcid-mcp-app/releases) list what changed in each.

## Use with Claude Desktop

Add this to `claude_desktop_config.json` (on macOS: `~/Library/Application Support/Claude/`), then restart Claude Desktop:

```json
{
  "mcpServers": {
    "orcid": {
      "command": "node",
      "args": ["/absolute/path/to/orcid-mcp-app/dist/server/index.js"]
    }
  }
}
```

If the Python orcid-mcp-server is also configured, replace it with this one: the tool names are the same. Its `ORCID_CLIENT_ID` and `ORCID_CLIENT_SECRET` can stay in `env`, or go.

Claude Desktop remembers whether each tool is switched on by the entry's name and the tool's name. If you reuse the Python server's entry name and had switched any of its tools off, they stay off here, and Claude will not see them (it may say, for example, that there is no name search). Check that all of the entry's tools are switched on in Claude Desktop.

## Use with Claude Code

```bash
claude mcp add orcid -- node /absolute/path/to/orcid-mcp-app/dist/server/index.js
```

## Configuration

Every setting is optional.

| Variable | Purpose | Default |
|---|---|---|
| `ORCID_CLIENT_ID`, `ORCID_CLIENT_SECRET` | A public API client's credentials, for a larger daily allowance. Both or neither | none |
| `OPENALEX_API_KEY` | An OpenAlex key, for ranking experts by OpenAlex with a budget of its own ($1 a day, free from openalex.org). Without one, the free $0.10 a day shared by the IP address is used | none |
| `OPENALEX` | `off` stops the app contacting OpenAlex: searches asking for it rank from ORCID records instead | on |
| `VIEWS_START` | Whether views arrive `folded` or `open` | `folded` |
| `FULL_TEXT_LINKS` | Where "Full text" links go: `libkey`, `resolver` or `off` | `libkey`, or `resolver` when `LINK_RESOLVER_URL` is set |
| `LIBKEY_LIBRARY_ID` | Your library's LibKey number, to skip LibKey's "choose your library" step | none |
| `LINK_RESOLVER_URL` | Your library's link resolver or proxy; see [Full-text links](#full-text-links) | none |
| `FULL_TEXT_LINK_NAME` | What the link's destination is called, e.g. `Example University Library` | `LibKey`, or `library link resolver` |
| `TRANSPORT` | `stdio`, or `http` | `stdio` |
| `PORT` | Port for the HTTP transport | `3000` |
| `HOST` | Address the HTTP transport listens on | `127.0.0.1` |
| `MCP_AUTH_TOKEN` | Secret for the HTTP transport, presented as `Authorization: Bearer <secret>` or `/mcp?key=<secret>` | none |

### Credentials and limits

ORCID's limits, from its FAQ in December 2026:

| | Without credentials | With credentials |
|---|---|---|
| Reads a day | 25,000 for each IP address | 100,000 for each client |
| Requests a second | 12, with bursts of 40 | the same |
| Search results reachable | the first 10,000 | the same |

Credentials change the daily allowance and nothing else: the same public data comes back either way. To get them, sign in at orcid.org, open Developer tools, and register a public API client; it is free.

When both are set, the server exchanges them once for a read-only token and sends it with each request. If ORCID refuses them, the server says so once in its log and carries on without. Requests go one at a time, a tenth of a second apart, so the per-second limit cannot be passed however many tools are called together. A reply that says ORCID is busy, or a dropped connection, is tried again up to three times.

The HTTP transport (`POST /mcp`, `GET /health`) listens on `127.0.0.1` unless `HOST` says otherwise, sends no CORS headers, and refuses to start on an address other computers can reach unless `MCP_AUTH_TOKEN` is set. Everyone who uses one HTTP server shares its memory of the last list shown, so "export those" exports whichever list was shown last.

### Full-text links

A work with a DOI gets a "Full text" link that sends the reader to a copy through a library: with LibKey, by its DOI; or with a link resolver. Four settings, all optional, decide where it goes.

| You want | Set | A work's link becomes |
|---|---|---|
| LibKey, each reader choosing their own library (the default) | nothing | `https://libkey.io/10.1087/20120404` |
| LibKey for one library | `LIBKEY_LIBRARY_ID=603` | `https://libkey.io/libraries/603/10.1087/20120404` |
| Your library's link resolver | `LINK_RESOLVER_URL=https://resolver.example.edu/openurl` | that address with an OpenURL request for the work added |
| Your library's proxy, or any other address | `LINK_RESOLVER_URL=https://ezproxy.example.edu/login?url=https://doi.org/{doi}` | the address with the work's details filled in |
| No library link | `FULL_TEXT_LINKS=off` | none; the DOI remains |

- **LibKey** is a service libraries subscribe to. With no library number, a reader picks their library the first time and LibKey remembers it in their browser. Your library's number is the one after `/libraries/` in the LibKey or BrowZine addresses your library uses.
- **A link resolver** (Alma or Primo, SFX, 360 Link, EBSCO Full Text Finder and others) takes an [OpenURL](https://en.wikipedia.org/wiki/OpenURL). Give its base address with no placeholders, and the app adds what it knows of the work.
- **A template** is an address with placeholders in braces: `{doi}`, `{doi_url}`, `{title}`, `{journal}`, `{year}`, `{author}`, `{volume}`, `{issue}`, `{page}`, `{issn}` and `{isbn}`. A work that lacks something the template asks for gets no link.

A setting the app cannot use is ignored, and the server says so in its log when it starts. RIS and BibTeX files carry the DOI, not the library link.

### Searching

`search_type` says how the query is read:

| search_type | The query is | Sent to ORCID as |
|---|---|---|
| `name` (default) | A person's name, in any order. An ORCID iD here finds that record | every word, in the registered name, the published name or the other names |
| `affiliation` | An organisation's name, ROR ID or GRID ID | `affiliation-org-name:"…"`, `ror-org-id:"…"` or `grid-org-id:"…"` |
| `keyword` | A keyword people put on their own record. Few people add them: for a topic, `orcid_find_experts` finds far more | `keyword:"…"` |
| `doi` | A DOI | `doi-self:"…"`: the people who list it among their works |
| `advanced` | ORCID's Solr syntax, as written | unchanged |

Every reply gives the query as it was sent, so it can be corrected and sent again as `advanced`. In advanced queries a field applies only to what follows it directly, so group words: `family-name:(Garcia AND Lopez)`.

### Finding experts on a topic

`orcid_find_experts` looks for a topic in four parts of a record, chosen with `search_in`: the titles of the person's works, the keywords they chose, their biography, and the titles of their grants. Titles find by far the most people: in December 2026, "systematic review" was in 441,744 people's work titles and 1,254 people's keywords.

| Argument | What it does | Sent to ORCID as |
|---|---|---|
| `topic`, `synonyms` | Words or phrases, any of which may match. A phrase is matched as a phrase; one word may end in `*` (`librar*`) | `work-titles:("…" OR "…")`, and the same for `keyword`, `biography` and `funding-titles` |
| `also_require` | Words or phrases that must match as well, in the same parts | another group, joined with `AND` |
| `institution`, `institution_when` | An organisation by name, now (`current`, the default), in the past (`past`) or ever (`any`); or by ROR or GRID ID, which covers any time | `current-institution-affiliation-name:"…"`, `past-institution-affiliation-name:"…"`, `affiliation-org-name:"…"` or `ror-org-id:"…"` |
| `exclude_institution` | Leave out people who were ever at an organisation, by name, ROR ID or GRID ID | `NOT affiliation-org-name:"…"`, `NOT ror-org-id:"…"` or `NOT grid-org-id:"…"` |
| `has_funding` | Only people with grants on their record | `funding-titles:[* TO *]` |
| `reviews_for` | Only people who list peer reviews for a journal, by ISSN | `peer-review-group-id:"issn:…"` |
| `active_since` | Only records changed since a year, month or day | `profile-last-modified-date:[… TO NOW]` |
| `sort` | `relevance` (the default) or `recently_updated` | the `sort` parameter |

Results come in ORCID's relevance order. That is not a ranking by how much each person has published on the topic, and the reply says so. ORCID's search cannot filter by publication year, country, department or job title either. Screening does both, by reading each candidate's record.

#### Screening

Any of these arguments makes the tool read the records of the first candidates (`screen_limit`, 100 by default, at most 200) and then filter and rank them itself:

| Argument | What it does |
|---|---|
| `published_since`, `published_until` | Only people with a work whose title matches the topic, published in these years |
| `min_matching_works` | Only people with at least this many matching works (in those years, when given) |
| `countries` | Only people with a current position in one of these countries, by two-letter code or English name |
| `departments`, `roles` | Only people with a current position whose department or role contains one of these words. Country, department and role must all fit one position |
| `rank_by` | `relevance` (ORCID's order), `matching_works` (most first) or `recent_matching_works` (most in this year and the four before) |

- A matching work is one whose title (or subtitle, or translated title) holds the topic or a synonym, read the way the search reads them: phrases as phrases, plurals allowed, accents ignored, `librar*` as a stem. Someone found through their keywords, biography or grants may have none.
- A current position is an employment with no end date, or one that ends this year or later.
- Each record takes about a tenth of a second at ORCID's pace: 100 candidates take 10 to 15 seconds. The records read are kept for 10 minutes, so the next page, or the same search with other screening filters, asks ORCID nothing more.
- When there are more candidates than `screen_limit`, only the first are read, in the order `sort` gives. The reply and the view say so; narrowing the search (an institution, for example) lets screening cover everyone.
- One unreadable record is left out and counted; if none can be read, the tool reports ORCID's error.
- Ranking by output favours senior, prolific authors, and those who title their work in English. `recent_matching_works`, and `orcid_build_panel`'s balance by career stage, offset it.
- Someone missing from the results is not proof they are not an expert: records are kept by their owners, and a topic only in an abstract is not in a title.

#### Ranking by OpenAlex

With `source: "openalex"`, OpenAlex ranks the experts and ORCID supplies their profiles. ORCID's search can find people but not count their output; OpenAlex can, across titles and abstracts, in one request.

1. OpenAlex finds the works whose title or abstract holds the topic (or a synonym, with each of `also_require`), within the years, institution and countries asked for, leaving out works with more than `max_authors` authors (20 by default). It counts each author's matching works and returns the 200 with most.
2. The app reads those 200 authors from OpenAlex, in two requests, and keeps those who fit: at the institution now (`current`), before (`past`) or ever (`any`), counting a school or hospital as part of its university; never at `exclude_institution`; publishing now in one of `countries`; with at least `min_matching_works`.
3. ORCID looks up the kept authors who have an ORCID iD, 50 to a search, and applies `has_funding`, `reviews_for` and `active_since` as it does. Authors without an iD are counted and named, not listed.

Each person comes back with their ORCID names and organisations, and OpenAlex's count of matching works, total works, h-index, citations and where they publish now. The reply gives the ranking request, so it can be checked or rerun, and what it cost.

- **Cost.** A search costs about $0.001 to $0.002 against OpenAlex's daily budget: $0.10 a day without a key, shared by everyone on the same IP address (about 50 searches), or $1 a day with a free `OPENALEX_API_KEY`. A name for the institution costs one search more; a ROR ID is a free lookup. The ranking is kept for 10 minutes, so paging costs nothing.
- **Fallback.** If OpenAlex is turned off (`OPENALEX=off`), its budget is spent, or it cannot be reached, the tool ranks from ORCID records instead (screening, by matching works) and says why at the top of the reply and the view.
- **Why `max_authors`.** In a test on "scoping review" or "systematic review" at Northwestern, 2021–2025, a few consortium papers with one Northwestern author filled the top 200 with outside coauthors: 20 of the 200 were at Northwestern. Leaving out works with more than 20 authors raised that to 106.
- **Not with OpenAlex:** `departments` and `roles` (they come from ORCID records), `*` endings (OpenAlex matches the forms of a word itself), and `search_in`, `sort` and `screen_limit`, which belong to ORCID's search.
- OpenAlex builds author profiles automatically and sometimes merges or splits people. Where its profile and an ORCID record disagree, the record, kept by the person, is the better guide.

### Snowballing from a researcher

`orcid_snowball` starts from one person, the seed, and finds the people who share their works, two ways:

- **By DOI.** For each of the seed's works with a DOI, ORCID's search finds everyone who lists that DOI on their own record (`digital-object-ids:"…"`).
- **By contributor iD.** The seed's works are read in full, 100 to a request, and anyone a work names as a contributor with an iD is added. One more search gets the names and organisations of people found only this way.

| Argument | What it does |
|---|---|
| `topic`, `synonyms` | Only the seed's works whose titles hold these words, matched as screening matches them |
| `published_since`, `published_until` | Only the seed's works published in these years |
| `max_works` | The seed's works to check, newest first: 50 by default, at most 200 |
| `max_team` | Leave out works with more people on ORCID than this (50 by default), so a consortium paper does not swamp the list. The reply names the works left out |
| `min_shared` | Only people sharing at least this many works |

- Six searches run at once, spaced by the app's pacing: a researcher with 37 works took 4.3 seconds and found 75 people. The result is kept for 10 minutes, so paging does not search again.
- People come back with the most shared works first, then the most recent, then by name. Each says how they were found.
- Counts are a floor: coauthors without an ORCID iD, or who do not list the work on their record, are not found.
- If one search fails, the reply says how many failed and carries on; if all fail, it reports ORCID's error.

### Checking for conflicts of interest

`orcid_check_conflicts` reads the record of every author (up to 20) and every possible reviewer (up to 50), about a tenth of a second each, and compares each pair:

- **Shared works**: both list a work published in the years checked, with the same DOI, or the same title within a year of each other; or an author's own work names the reviewer as a contributor with their iD (the authors' works in the window are read in full for this). Titles under 20 characters or three words ("Editorial") are not compared.
- **Shared organisations**: both were at one organisation in overlapping years within the window, matched by ROR or other identifier, else by name ("The" and punctuation aside). Employment, education, qualifications and invited positions count; memberships and service do not. An entry without dates counts as all the time; the same department, when both name it, is shown.

| Argument | What it does |
|---|---|
| `authors` | The authors' or applicants' iDs |
| `reviewers` | The possible reviewers' iDs. Leave out to check the first 50 people `orcid_search`, `orcid_find_experts` or `orcid_snowball` last listed |
| `years` | Years back from this year: 4 by default, as the NSF's 48 months |

The reply gives the evidence, not a verdict: the policy that applies decides. A clear result means only that the records show nothing in common: advisors and students, family, money and friendships are not on ORCID, and an empty record shows nothing at all. Records read are kept for 10 minutes, so a second check with a changed list reads only the new people.

### Finding reviewers

`orcid_find_reviewers` puts the expert search and the conflict check together. It ranks the topic's experts with OpenAlex (the default) or by reading ORCID records (`source: "orcid"`, or when OpenAlex is off or out of budget, which the reply says), leaves out the authors, checks the first `max_candidates` (30 by default, at most 50) against every author, and suggests the clear ones in rank order. Those left out are listed with the author and the evidence. `min_matching_works` defaults to 2; `published_since`, `countries` and `exclude_institution` narrow the candidates. The suggestions become the last list, so `orcid_build_panel` and `orcid_export_csv` work from them.

### Building a panel

`orcid_build_panel` takes people in list order (the last list, or `orcid_ids`) under hard limits:

| Argument | What it does |
|---|---|
| `size` | Members wanted: 5 by default, at most 20 |
| `max_per_institution` | At most this many from one institution, by current employment (ROR or name): 1 by default |
| `max_per_country` | At most this many from one country |
| `avoid_coauthors` | No two members who list a work from the last `years` in common: on by default |
| `balance` | Someone who adds a country or career stage the panel lacks may jump up to five places for each: on by default |

Career stage is read from the year of the earliest dated work on the record (early under 10 years ago, mid 10 to 19, senior 20 or more), so a sparse record looks junior. The reply names alternates who would fit if a member declines, the people passed over and why, and the panel's gaps: fewer members than asked, one country only, no early-career or senior member, members with no country or employment on their record.

### Collecting a list's works

`orcid_collect_works` reads the record of each person on the last list (the first 50), or of `orcid_ids`, and keeps the works that match:

| Argument | What it does |
|---|---|
| `topic`, `synonyms` | Only works whose titles hold these words, matched as screening matches them. Leave out for every work |
| `published_since`, `published_until` | Only works published in these years |
| `work_types` | Only these ORCID types (`journal-article`, `book-chapter`, `preprint`, `data-set`…); "Book chapter" is read as `book-chapter` |
| `sort` | `newest` (default), `most_listed` (works most people on the list share first) or `title` |

Works with the same DOI, or the same title (20 characters and three words or more) in the same year, are one work, listed by everyone who has it; the copy kept is the one on the record of the first person on the list. The reply counts works by type before the type filter and by person. Each result gets a collection id; `orcid_export_ris` or `orcid_export_bibtex` with `collection` exports the whole collection (the first 200), each work read in full on its own record. The view's export buttons use the id, so a list shown in between does not change what they export.

### Spreadsheets of people

`orcid_export_csv` saves the people last listed by `orcid_search`, `orcid_find_experts`, `orcid_snowball`, `orcid_check_conflicts`, `orcid_find_reviewers` or `orcid_build_panel` as a CSV file (UTF-8 with a byte order mark, so Excel reads accented names). Every row has rank, name, iD, its address, given and family names, organisations and public emails; then come the list's own columns:

| List | Extra columns |
|---|---|
| Screened experts | works, matching works (in all years and in the years asked for), recent matching works, first and last matching year, current positions |
| Experts ranked by OpenAlex | OpenAlex ID, matching works, works, citations, h-index, institutions |
| Snowball | shared works, latest shared year, how found, shared titles |
| Conflict check | the result, number of conflicts, with whom, shared works and shared organisations; added to the list that was checked, when the reviewers came from one |
| Reviewers | the expert columns of the ranking, and the conflict check's result |
| Panel | the list's own columns, then member or alternate, why, country, career stage and first work year |

The file holds the whole list, not only the page shown, except for a search without ranking, which keeps the page shown. `orcid_ids` exports given people instead, looked up 50 to a search. A cell that would start a formula (`=`, `+`, `-`, `@`) is started with an apostrophe. Only emails people have made public appear, up to 1,000 people a file: the export is meant for contacting a shortlist, not for building mailing lists.

### Works

- A record lists each work as a summary. With `details` on (the default), the works on the page are read in full, for contributors and abstracts, in one further request.
- ORCID has no fields for volume, issue, pages or publisher. Many works carry a BibTeX citation that has them, and that names the authors: the app reads the citation for what the fields lack, and marks contributors that came from it.
- A work that several sources added is shown once, as the version the person prefers, with a note of how many versions there are.
- The person the record belongs to is not always among the contributors named, and their place in the author list is not recorded.
- For citation counts, retraction status or a fuller record of one work, take its DOI to a source that has them, such as Crossref or OpenAlex.

### Exports

In order of preference, the export tools take: a collection from `orcid_collect_works`, by its id; the works named by `put_codes`; else every work on the record named by `orcid_id`, up to 200, newest first; else the list `orcid_read_works` or `orcid_collect_works` last returned. A call to either that fails clears that list, so the works before it are not exported by mistake; `orcid_export_csv` does the same for the last list of people. A work the record names no contributors for is exported without authors, and the reply says how many. A file of more than 100 records is left out of the text reply unless `include_file` is true; the view's Download button always has it.

### What the server keeps

Nothing is written to disk. While it runs, the server holds in memory the last eight records read, for ten minutes each (so reading a profile and then listing its works asks ORCID once), up to 3,000 works it has read in full (so paging back and exporting do not fetch them again), the last list of works, the last four collections of works, the last list of people shown (for "export those" and "check those"), and up to 200 records read for conflict checks, for ten minutes each. All are gone when the server stops.

### Other services contacted

- `pub.orcid.org`, for everything.
- `orcid.org/oauth/token`, once, only when credentials are set. The client ID and secret are sent nowhere else, and are never written to the log.
- `api.openalex.org`, only for a topic search with `source: "openalex"`, and never when `OPENALEX=off`. It is sent the topic and limits, and the key when one is set; the key is never written to a reply or the log.

The views load nothing from the network: fonts are built in. Links you press open in your browser.

## Development

```bash
npm test                # offline: unit tests, and end-to-end tests with ORCID replaced by canned replies
npm run typecheck:test  # type-checks the tests and scripts, which neither npm test nor the build does
npm run build           # type-checks the views against the server's output types, then builds everything
npm run test:live       # thirteen checks against the real ORCID and OpenAlex, using its own example record; needs the network
npm run preview         # writes dist/preview/*.html: each view with made-up data, to open in a browser
```

`test/contrast.test.ts` checks every text and background colour pairing in both themes against WCAG AA.

The preview pages check layout and colour only. Links, the clipboard, downloads and tool calls from a view go through the host, so test those in Claude Desktop.

### Layout

- `server/tools/` holds the tools; `server/services/` the ORCID client, the query builder, the readers for records, works and funding, screening, snowballing, OpenAlex ranking, the conflict check, panel building, and the RIS, BibTeX and CSV writers; `server/output-types.ts` the structured data each tool returns.
- `ui/` holds one page per tool and `ui/shared/` the components and styles. Each view is built into a single self-contained HTML file with fonts inlined, because views run in a sandboxed frame with no network.
- The look is a house style shared with sibling apps. An app sets only `--app-accent` and `--app-accent-soft` at the top of `ui/shared/styles/base.css`.

### Quirks of ORCID that the server handles

- A search ORCID cannot parse comes back as HTTP 500 with the parser's complaint inside. The server reports the complaint and does not retry.
- A search field applies to the next word only. Names are grouped and organisations and keywords sent as phrases.
- Search pages only to result 10,000, and at most 1,000 rows at a time.
- Most values arrive wrapped (`{"value": "…"}`), dates as separate year, month and day, any of which may be missing.
- Going over the burst limit gets HTTP 503, not 429.
- A retired duplicate iD is answered with error 9007, whose message names the record that replaced it.
- Funders and employers sometimes fill a city they do not know with "n/a"; the server leaves those out.
- Some sources put the journal's name in a work's subtitle; the server drops a subtitle that only repeats the journal.
- Contributor names arrive as each source wrote them: "Laurel L. Haak", "Haak, L.L." or "Haak LL". Exports turn them family-first by rule, keeping particles such as "van der" or "De" with the family name, and keep a group's name whole. A family name in capitals is told from initials ("Ilhak LEE", "Haak LL"). The rule is wrong for some names, for example a family name of two words with nothing joining them ("Federico García Lorca"), and a group with no telltale word in its name.

## Citing

To cite the app, use the DOI [10.5281/zenodo.25471509](https://doi.org/10.5281/zenodo.25471509), which always resolves to the latest release; each release on [Zenodo](https://doi.org/10.5281/zenodo.25471509) also has a DOI of its own. GitHub's "Cite this repository" button gives the same record from [CITATION.cff](CITATION.cff).

## License

MIT; see [LICENSE](LICENSE). The bundled fonts (Fraunces, Inter, JetBrains Mono) are under the SIL Open Font License; see `ui/shared/fonts/`.
