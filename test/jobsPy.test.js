import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

// bin/jobs.py with its network call swapped for fixtures: board parsing, probe output, Workday URL forms.
const py = String.raw`
import json, sys
sys.path.insert(0, 'bin')
import jobs
FIX = {
    'boards-api.greenhouse.io': {'jobs': [
        {'title': 'Senior Frontend Engineer', 'location': {'name': 'Remote US'}, 'absolute_url': 'https://gh/1', 'first_published': '2026-12-01T00:00:00Z', 'content': '&lt;p&gt;React &amp;amp; Vue&lt;/p&gt;'},
        {'title': 'Account Executive', 'location': {'name': 'NYC'}, 'absolute_url': 'https://gh/2', 'content': ''}]},
    'api.lever.co': [],
    'api.ashbyhq.com': {'jobs': [{'title': 'Staff Engineer', 'location': 'SF', 'isRemote': True, 'jobUrl': 'https://ab/1',
                                   'compensation': {'compensationTierSummary': '$200K'}, 'publishedAt': '2026-11-02', 'descriptionHtml': ''},
        {'title': 'Hybrid Engineer', 'location': 'SF', 'isRemote': True, 'workplaceType': 'Hybrid', 'jobUrl': 'https://ab/2'},
        {'title': 'Office Engineer', 'location': 'SF', 'isRemote': False, 'workplaceType': 'OnSite', 'jobUrl': 'https://ab/3'}]},
}
def get(url, body=None):
    for host, d in FIX.items():
        if host in url: return json.dumps(d), url
    raise OSError('down')
jobs.get = get
print(jobs.probe('acme'))
jobs.board('gh', 'acme', 'Frontend')
print(jobs.workday_spec('https://acme.wd5.myworkdayjobs.com/en-US/External/'))
print(jobs.workday_spec('acme.wd5.myworkdayjobs.com/acme/External'))
`;

test('jobs.py parses boards and Workday specs', () => {
    const out = execFileSync('python3', ['-I', '-B', '-c', py], { encoding: 'utf8' }).split('\n');
    assert.equal(out[0], 'gh:acme total=2 eng=1');
    assert.equal(out[1], '   Senior Frontend Engineer | Remote US | no pay listed | 2026-12-01 | https://gh/1');
    assert.equal(out[2], 'ashby:acme total=3 eng=3');
    assert.equal(out[3], '   Staff Engineer | SF (remote) | $200K | 2026-11-02 | https://ab/1');
    // Ashby sets isRemote on hybrid jobs too; the workplace type wins.
    assert.equal(out[4], '   Hybrid Engineer | SF (hybrid) | no pay listed | - | https://ab/2');
    assert.equal(out[5], '   Office Engineer | SF (on-site) | no pay listed | - | https://ab/3');
    assert.ok(out.includes('React & Vue'));
    assert.ok(out.includes("('acme.wd5.myworkdayjobs.com', 'acme', 'External')"));
    assert.ok(out.includes("['acme.wd5.myworkdayjobs.com', 'acme', 'External']"));
});
