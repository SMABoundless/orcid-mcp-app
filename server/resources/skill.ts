// A guide to the tools, offered as a resource for clients that read them, and
// in short as the server's instructions for those that do not.
import type { McpServer } from "@modelcontextprotocol/server";

export const SKILL_URI = "skill://orcid-guide/SKILL.md";

/** Read by every client on connecting: short, as it costs context in every conversation. */
export const INSTRUCTIONS = `ORCID is the registry of researcher identifiers: each person has one iD (0000-0002-1825-0097) and a record they control, holding names, biography, employment and education, works, funding and peer reviews. A record shows only what its owner, or a service acting for them, added and made public, so records range from complete to empty: an empty section means "not shown", never "none".
Find a person: orcid_search (by name; affiliation= narrows to an organisation by name or ROR ID, to tell namesakes apart; search_type affiliation, keyword, doi or advanced).
Find people who work on a topic: orcid_find_experts (work titles, keywords, biography, grant titles; filters by institution, funding, journal reviewed for, recent activity). Its order is ORCID's relevance; rank_by matching_works, years, country, department or role read the top records (10-15 s for 100). source openalex ranks by matching works in OpenAlex titles and abstracts (h-index, citations; ORCID fallback).
Grow from one person: orcid_snowball (everyone sharing their works, by DOI and contributor iD, with a network; limit to a topic or years).
One person, by iD: orcid_read_record (profile, with dated employment and education), orcid_read_works (works, with contributors and abstracts; filters by year and type), orcid_read_funding (grants).
Reviewers: orcid_find_reviewers (topic experts without conflicts with the authors), orcid_check_conflicts (recent shared works and organisations; defaults to the last people list), orcid_build_panel (a balanced panel from a list).
A list's works: orcid_collect_works (by topic, years and type, merged across records).
Files: orcid_export_ris, orcid_export_bibtex (works last listed or collected, by put-code, or a whole record); orcid_export_csv (people last listed).
Confirm the right person before reporting their works: compare organisations and field, as many share a name. Say what a record does not show. The fuller guide is the resource ${SKILL_URI}.`;

export const SKILL = `---
name: orcid-guide
description: How to use the ORCID MCP App's tools well: finding the right researcher, finding experts on a topic, finding reviewers without conflicts of interest and building panels, reading their profile, works and funding, collecting a list's works, and exporting works to reference managers and people to spreadsheets.
---

# Using the ORCID tools

ORCID gives each researcher a persistent identifier, the ORCID iD, and a record they control. The tools read ORCID's Public API, which serves whatever people have made public.

- It is **strong on**: telling people apart (the iD is the same whatever the name's spelling), current and past affiliations with dates when people or their employers add them, links to other identifiers (Scopus Author ID, ResearcherID), and a list of works curated by the person.
- It is **weak on**: completeness. A record holds what its owner or a connected service (Crossref, Scopus, DataCite, their university) added. Many records hold a name and nothing else. Works lists miss items and repeat others. Nothing here counts citations.

## Choosing a tool

| Task | Tool |
|---|---|
| Find someone by name | orcid_search, search_type name |
| Tell namesakes apart | orcid_search with affiliation (an organisation's name or ROR ID) |
| Everyone at an organisation | orcid_search, search_type affiliation; a ROR ID is exact, a name matches the phrase |
| People who work on a topic, optionally at one institution | orcid_find_experts |
| The people someone works with, or more experts like a known one | orcid_snowball |
| People who describe themselves with a keyword | orcid_search, search_type keyword (few people add keywords: orcid_find_experts finds far more) |
| Who lists a DOI among their works | orcid_search, search_type doi |
| Anything else ORCID's search can do | orcid_search, search_type advanced |
| Someone's profile, career and identifiers | orcid_read_record |
| Someone's works | orcid_read_works; year_from, year_to and work_type filter them |
| Someone's grants | orcid_read_funding |
| A file for Zotero or EndNote | orcid_export_ris |
| A file for LaTeX | orcid_export_bibtex; pass taken_keys to avoid key clashes |
| Suggest reviewers for a manuscript or grant, without conflicts | orcid_find_reviewers |
| Check reviewers or a panel against authors or applicants | orcid_check_conflicts |
| Pick a balanced panel from a list of people | orcid_build_panel |
| The works of a list of people on a topic, as one list or a file | orcid_collect_works, then orcid_export_ris or orcid_export_bibtex with its collection id |
| A spreadsheet of the people found | orcid_export_csv |

## Finding the right person

Names are not unique, and people write them in several ways. A name search matches every word in any order, across the registered name, the name the person publishes under and their other names. So:

- Start with the name as given. If several people come back, add affiliation.
- Compare the organisations listed with each result against what you know. They are every organisation on the record, past and present, in no particular order.
- A record with no organisations and no works cannot be confirmed as anyone in particular. Say so instead of guessing.
- When you already have an ORCID iD, skip the search: the read tools take it directly.

## Finding experts on a topic

orcid_find_experts looks for a topic in the titles of people's works, the keywords they chose, their biography and the titles of their grants. Titles find by far the most: "systematic review" is in 441,744 people's work titles and 1,254 people's keywords.

- A phrase is matched as a phrase. One word may end in * to match its endings: librar* finds library, librarian, librarianship.
- synonyms are other words for the topic, any of which may match. also_require adds words that must match too: topic "systematic review" with also_require ["librar*"] finds people whose titles mention both.
- institution narrows to an organisation. By name, institution_when chooses current (the default), past or any. A ROR ID is exact but covers any time: ORCID cannot tell current from past for it.
- has_funding keeps people with grants on their record; reviews_for keeps people who list peer reviews for a journal, by ISSN; active_since keeps records changed since a date.
- sort recently_updated puts records changed most recently first, a fair stand-in for "still active".
- Without screening, the order is ORCID's relevance score, not how much each person has published on the topic.

### Screening

ORCID's search cannot filter by publication year, country, department or job title, or rank by output. Screening does, by reading the records of the first screen_limit candidates (100 by default, at most 200; 10-15 seconds for 100). Any of these turns it on:

- published_since / published_until: only people with a matching work in those years. min_matching_works: at least this many.
- countries (code or English name), departments, roles (words the name contains): only people with a current position that fits all of them. A current position is an employment with no end date.
- rank_by: matching_works (most first, in the years asked for) or recent_matching_works (this year and the four before).

A matching work is one whose title holds the topic or a synonym. Each person comes back with their counts, matching works by year, latest matching titles and current positions; the reply says how many candidates were read and why the others were left out. When there are more candidates than screen_limit, only the first are read: say so, and narrow the search (an institution) to cover everyone. Changing screening filters or paging within 10 minutes reuses the records already read, so try several filters on one search freely.

### Ranking by OpenAlex

source openalex asks OpenAlex to rank instead: it finds works with the topic in the title or abstract, counts each author's matching works, and keeps the 200 authors with most who fit the institution (current, past or any; a medical school counts as its university), countries, years and min_matching_works. ORCID then gives the profiles of those with an iD and applies has_funding, reviews_for and active_since. Prefer it for "who has published most on X", or when ORCID screening would read only a fraction of the candidates.

- Works with more than max_authors authors (default 20) are left out, or a consortium paper floods the list with outside coauthors.
- No * endings (OpenAlex matches word forms itself); departments and roles need source orcid.
- About $0.001-0.002 a search from OpenAlex's daily budget ($0.10 without a key, $1 with OPENALEX_API_KEY). The reply says what it cost.
- If OpenAlex is off, out of budget or unreachable, the tool screens ORCID records instead and says why: tell the user.
- OpenAlex's author profiles are built automatically and can merge or split people; prefer the ORCID record where they disagree.

## Snowballing from a researcher

orcid_snowball starts from one person (the seed). Each of the seed's works with a DOI is one search for everyone who lists that DOI; the seed's full works add anyone named as a contributor with an iD. Six searches run at once: 50 works take about 5 seconds.

- topic and synonyms keep to the seed's works whose titles hold them; published_since / published_until to some years. Use these to snowball within one subject.
- max_works (default 50, at most 200) caps the works checked, newest first. max_team (default 50) leaves out works with more people on ORCID than that, which the reply names; raise it for fields with large teams.
- Results are most shared works first. Two people linked in the network share a work with each other as well as with the seed.
- To grow a list, snowball again from the people sharing most, or from a researcher orcid_find_experts found. Paging within 10 minutes reuses the searches.
- Counts are a floor: coauthors without an iD, or who do not list the work, are missed.

## Checking for conflicts of interest

orcid_check_conflicts compares each author (up to 20) with each possible reviewer (up to 50) by reading every record, about a tenth of a second each. Leave reviewers out to check the first 50 people orcid_search, orcid_find_experts or orcid_snowball last listed: find experts, then clear them.

- A shared work is one both list, published in the years checked, with the same DOI or the same title (within a year). Short titles such as "Editorial" are not compared.
- A shared organisation is one both were at in overlapping years within the window, matched by ROR or other identifier, else by name. Employment, education, qualifications and invited positions count; memberships and service do not. The same department, when both name it, is shown.
- years (default 4, as the NSF's 48 months) counts back from this year. Journals and funders differ: NIH asks about 3 years of collaboration, many journals 5.
- Report the evidence, not a verdict: the policy that applies decides. A clear result means only that the records show nothing in common. Advisors and students, family, money and friendships are not on ORCID; empty records show nothing at all.

## Finding reviewers and building a panel

orcid_find_reviewers takes a topic (and synonyms) and the authors' iDs. It ranks the topic's experts by OpenAlex (source openalex, the default; matching works in titles and abstracts) or by reading ORCID records (source orcid, or when OpenAlex is off or out of budget, which the reply says), leaves out the authors, and checks the first max_candidates (default 30, at most 50) for conflicts as orcid_check_conflicts does. The clear ones are suggested in rank order; the others are listed with the author and the evidence. min_matching_works defaults to 2, so a reviewer has published on the topic more than once. A check of 30 takes about 5 seconds.

The conflict check also reads the authors' own works in full: a coauthor an author's work names by iD is found even when their own record does not list the work.

orcid_build_panel picks size people (default 5) from the last list, best first, or from orcid_ids:
- Hard limits: max_per_institution (default 1; by current employment, ROR or name), max_per_country (optional), avoid_coauthors (default true: no two who list a work from the last years in common).
- balance (default true) lets someone who adds a country or career stage the panel lacks jump up to five places for each; false keeps strict list order.
- Career stage comes from the earliest dated work on the record: early under 10 years ago, mid 10-19, senior 20 or more. A sparse record looks junior: say so when it matters.
- The reply gives alternates who would fit if someone declines, the people passed over with why, the mix of countries and stages, and the gaps. A list from orcid_find_reviewers is already clear of conflicts with the authors; any other list is not, and the reply says so.

## Collecting a list's works

orcid_collect_works reads the records of the people last listed (the first 50), or orcid_ids, and keeps the works whose titles hold the topic (optional), in the years and of the work_types asked for (ORCID's types: journal-article, book-chapter, preprint, conference-paper, data-set and the rest; "Book chapter" is read as book-chapter). Works several people list are merged: the same DOI, or the same title in the same year. Each work says who on the list lists it; sort most_listed puts the works most of them share first.

- The reply counts works by type before the type filter, and by person, and says how many people have no matching work.
- The page shown is read in full, on each work's own record, for contributors and abstracts.
- The reply gives a collection id (c1, c2…). orcid_export_ris or orcid_export_bibtex with collection exports the whole collection, the first 200, read in full; straight after, no arguments do the same. The view's buttons export by the id.
- Records are read once for 10 minutes, so changing the topic, years, types or sort, or paging, is quick.
- Works are what people list, matched by title: a work missing from a record, or with the topic only in its abstract, is missed.

## Spreadsheets of people

orcid_export_csv saves the people last listed as a CSV file, one row each: rank, name, iD and its address, given and family names, organisations, public emails, then the list's own figures (screening's matching works, years and current positions; OpenAlex's counts; a snowball's shared works; a conflict check's results, added to the list it checked; a panel's members and alternates with country and career stage). It is the whole list, not only the page shown, except a search without ranking, which keeps the page shown. orcid_ids exports given people instead. Emails are only those people made public.

## Advanced search

search_type advanced takes ORCID's Solr syntax: field:value, joined with AND, OR and NOT, quotes round a phrase, brackets round a group. A field name applies only to what follows it directly, so group words: family-name:(Garcia AND Lopez), not family-name:Garcia Lopez.

Useful fields: given-names, family-name, given-and-family-names, credit-name, other-names, keyword, affiliation-org-name, current-institution-affiliation-name, past-institution-affiliation-name, ror-org-id, grid-org-id, doi-self, digital-object-ids, pmid-self, work-titles, grant-numbers, funding-titles, email (only public addresses), orcid, profile-last-modified-date.

Examples:
- family-name:Haak AND current-institution-affiliation-name:"Ronin Institute"
- ror-org-id:"https://ror.org/000e0be47" AND keyword:"machine learning"
- work-titles:"scholarly infrastructure"
- profile-last-modified-date:[2026-01-01T00:00:00Z TO NOW] AND affiliation-org-name:"Northwestern University"

## Reading records

- orcid_read_record gives the sections that have entries. Employment with no end date is ongoing. "Added by" names who put an item there: the person, or an organisation, which is stronger evidence.
- An iD with a mistyped character fails its built-in check and is reported before ORCID is asked.
- A retired duplicate iD is followed to the record ORCID points to, and the reply says so.

## Works

- A record lists works as summaries; with details on (the default) each listed work is read in full for its contributors and abstract. Contributors are often missing: then the authors are taken from the citation the record carries, when it has one, and otherwise none are shown.
- The person the record belongs to is not always among the contributors named, and their position in the author list is not recorded.
- Volume, issue, pages and publisher come from that citation too, so they are present for some works only.
- The same work added by several sources is shown once, as the version the person prefers.
- For citation counts, retraction status or a fuller record of one work, take its DOI to a source that has them (Crossref, OpenAlex).

## Exports

orcid_export_ris and orcid_export_bibtex export, in order of preference: a collection by its id; the works named by put_codes; else every work on the record named by orcid_id (up to 200, newest first); else the list orcid_read_works or orcid_collect_works last returned. A work with no contributors on the record is exported without authors, and the reply counts them.

## Limits

ORCID allows 25,000 reads a day from one address without credentials, and 100,000 with a free public API client (ORCID_CLIENT_ID and ORCID_CLIENT_SECRET). Search pages only to result 10,000: narrow the search to go further.
`;

export function registerSkill(server: McpServer): void {
  server.registerResource("ORCID guide", SKILL_URI, {
    title: "Guide to the ORCID tools",
    description: "When to use each ORCID tool, how to find the right person, and what an ORCID record can and cannot say",
    mimeType: "text/markdown",
  }, async uri => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: SKILL }] }));
}
