#!/usr/bin/env python3
"""Cheap job-board checks for search runs: one call covers many companies, no helper agent needed.

  jobs.py probe <slug>...                   which of Greenhouse/Lever/Ashby has this slug, and its engineering roles
  jobs.py board <gh|lever|ashby> <slug> [title-regex]   list roles; with a regex, print the matching postings' text
  jobs.py page <url> [regex...|--full]      a page's text: lines around each regex (default: pay, remote, stack words)
  jobs.py workday "<search>" <board url or host/tenant/site>...   search Workday boards, e.g. https://acme.wd1.myworkdayjobs.com/External
"""
import concurrent.futures as cf
import html
import json
import re
import sys
import urllib.request

UA = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/130'
ENG = re.compile(r'engineer|developer|architect|front.?end|full.?stack|programmer', re.I)
PAGE_KEYS = ['remote', 'salary', 'pay range', r'\$\d', 'on-call', 'react', 'vue', 'typescript', 'angular', 'node', 'python', 'java']


def get(url, body=None):
    headers = {'User-Agent': UA, 'Accept': 'application/json'}
    if body is not None:
        headers['Content-Type'] = 'application/json'
        body = json.dumps(body).encode()
    with urllib.request.urlopen(urllib.request.Request(url, data=body, headers=headers), timeout=25) as r:
        return r.read().decode('utf-8', 'replace'), r.geturl()


def text(h):
    h = re.sub(r'(?s)<script.*?</script>|<style.*?</style>', ' ', html.unescape(h or ''))
    return re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', h))).strip()


def where(j):
    # Ashby sets isRemote on hybrid jobs too, so the workplace type wins.
    kind = {'hybrid': 'hybrid', 'onsite': 'on-site', 'remote': 'remote'}.get(str(j.get('workplaceType') or '').lower())
    kind = kind or ('remote' if j.get('isRemote') else None)
    loc = j.get('location') or (j.get('categories') or {}).get('location')
    return f'{loc} ({kind})' if kind else loc


def comp(j):
    return (j.get('compensation') or {}).get('compensationTierSummary')


# Each ATS: board URL, then (title, location, url, pay, posted, body-html) for each job in its JSON.
ATS = {
    'gh': (lambda s: f'https://boards-api.greenhouse.io/v1/boards/{s}/jobs?content=true',
           lambda d: [(j['title'], j['location']['name'], j['absolute_url'], None,
                       (j.get('first_published') or j.get('updated_at') or '')[:10], j.get('content'))
                      for j in d.get('jobs', [])]),
    'lever': (lambda s: f'https://api.lever.co/v0/postings/{s}?mode=json',
              lambda d: [(j['text'], where(j), j['hostedUrl'], j.get('salaryRange'), '',
                          ' '.join([j.get('description', '')] + [l['content'] for l in j.get('lists', [])] + [j.get('additional', '')]))
                         for j in (d if isinstance(d, list) else [])]),
    'ashby': (lambda s: f'https://api.ashbyhq.com/posting-api/job-board/{s}?includeCompensation=true',
              lambda d: [(j['title'], where(j), j['jobUrl'], comp(j),
                          (j.get('publishedAt') or '')[:10], j.get('descriptionHtml'))
                         for j in d.get('jobs', [])]),
}


def jobs(kind, slug):
    url, parse = ATS[kind]
    return parse(json.loads(get(url(slug))[0]))


def line(j):
    title, loc, url, pay, posted, _ = j
    return ' | '.join(str(x) for x in (title, loc, pay or 'no pay listed', posted or '-', url))


def probe(slug):
    out = []
    for kind in ATS:
        try:
            found = jobs(kind, slug)
        except Exception:
            continue
        if not found and kind != 'gh':  # Lever/Ashby return an empty board for any slug
            continue
        eng = [j for j in found if ENG.search(j[0])]
        out.append(f'{kind}:{slug} total={len(found)} eng={len(eng)}')
        out += ['   ' + line(j) for j in eng]
    return '\n'.join(out) or f'-- {slug}: no Greenhouse/Lever/Ashby board'


def board(kind, slug, filt=None):
    for j in jobs(kind, slug):
        if filt and not re.search(filt, j[0], re.I):
            continue
        print('###', line(j))
        if filt:
            print(text(j[5])[:6000])


def page(url, keys):
    body, final = get(url)
    t = text(body)
    print('URL', final, '| LEN', len(t))
    print(t[:300])
    if '--full' in keys:
        print(t[:8000])
        return
    for k in keys or PAGE_KEYS:
        for m in list(re.finditer(k, t, re.I))[:2]:
            print(f'[{k}]', t[max(0, m.start() - 200):m.start() + 250])


def workday_spec(spec):
    """host/tenant/site, or a board URL like https://acme.wd1.myworkdayjobs.com/en-US/External."""
    if spec.startswith('http'):
        host, *path = spec.split('://', 1)[1].strip('/').split('/')
        return host, host.split('.')[0], [p for p in path if not re.fullmatch(r'[a-z]{2}-[A-Z]{2}', p)][0]
    return spec.split('/')


def workday(search, spec):
    host, tenant, site = workday_spec(spec)
    try:
        d = json.loads(get(f'https://{host}/wday/cxs/{tenant}/{site}/jobs',
                           {'appliedFacets': {}, 'limit': 20, 'offset': 0, 'searchText': search})[0])
    except Exception as e:
        return f'-- {spec}: {str(e)[:80]}'
    return '\n'.join([f'== {spec} total={d.get("total")}'] +
                     [f'   {j.get("title")} | {j.get("locationsText")} | {j.get("postedOn")} | https://{host}/en-US/{site}{j.get("externalPath")}'
                      for j in d.get('jobPostings', [])])


def main(argv):
    if len(argv) < 2 or argv[0] not in ('probe', 'board', 'page', 'workday'):
        sys.exit(__doc__)
    cmd, args = argv[0], argv[1:]
    try:
        if cmd == 'probe':
            with cf.ThreadPoolExecutor(12) as ex:
                for r in ex.map(probe, args):
                    print(r)
        elif cmd == 'board':
            board(*args[:3])
        elif cmd == 'page':
            page(args[0], args[1:])
        else:
            with cf.ThreadPoolExecutor(10) as ex:
                for r in ex.map(lambda s: workday(args[0], s), args[1:]):
                    print(r)
    except Exception as e:
        print('ERR', cmd, ' '.join(args[:2]), e)


if __name__ == '__main__':
    main(sys.argv[1:])
