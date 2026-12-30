// Run from the repository root with Node 22+ and an authenticated GitHub CLI.
// Only public, merged PRs in repositories outside this account are published.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const author = 'kudala-bharani';
const query = 'is:pr author:' + author + ' is:merged is:public -user:' + author;
const search = 'https://github.com/search?q=' + encodeURIComponent(query).replaceAll('%20','+') + '&type=pullrequests';
const first = '<!-- contributions:start -->', last = '<!-- contributions:end -->';
const day = 86400000;
const date = time => new Date(time).toISOString().slice(0,10);

function fetchPage(filter, page) {
  // argv only, no shell. Never log issue bodies, credentials or private metadata.
  return JSON.parse(execFileSync('gh', ['api','-X','GET','search/issues',
    '-f','q='+filter,'-F','per_page=100','-F','page='+page], {
    encoding:'utf8', maxBuffer:32*1024*1024, timeout:45000
  }));
}

function row(pr) {
  const repo = /^https:\/\/api\.github\.com\/repos\/([\w.-]+\/[\w.-]+)$/.exec(pr.repository_url)?.[1];
  const at = pr.pull_request?.merged_at;
  assert(repo && !repo.toLowerCase().startsWith(author+'/'), 'Unexpected repository');
  assert(!repo.split('/').some(x=>/^\.+$/.test(x)), 'Invalid repository');
  assert(pr.user?.login?.toLowerCase() === author && pr.state === 'closed', 'Unexpected author or state');
  assert(pr.html_url === 'https://github.com/'+repo+'/pull/'+pr.number, 'Unexpected PR link');
  assert(Number.isSafeInteger(pr.number) && pr.number>0 && typeof at==='string' && Number.isFinite(Date.parse(at)), 'Invalid PR');
  const title = typeof pr.title==='string' && pr.title.replace(/[\x00-\x1f\x7f]/g, ' ').trim();
  assert(title && title.length<=1024, 'Invalid PR title');
  return [at,repo,pr.number,title];
}

export function collect(get=fetchPage, today=Date.now()) {
  function pages(from, to, filter) {
    const start=get(filter,1);
    const count=start.total_count;
    assert(Number.isSafeInteger(count) && count>=0 && start.incomplete_results===false, 'Incomplete GitHub search');
    if(count>1000) {
      // GitHub caps search results at 1,000. Split into disjoint UTC date windows.
      const mid=Math.floor((from+to)/2);
      assert(mid>=from && mid<to, 'Too many results in a single day');
      const window=(a,b)=>pages(a,b,query+' merged:'+date(a*day)+'..'+date(b*day));
      const rows=window(mid+1,to).concat(window(from,mid));
      assert(rows.length===count,'Search changed during refresh');
      return rows;
    }
    const rows=[];
    for(let i=1;i<=Math.ceil(count/100);i++) {
      const chunk=i===1?start:get(filter,i);
      assert(chunk.incomplete_results===false && chunk.total_count===count, 'Search changed during refresh');
      assert(chunk.items.length===Math.min(count-rows.length,100), 'Truncated GitHub results');
      rows.push(...chunk.items.map(row));
    }
    return rows;
  }
  const all=pages(Date.UTC(2008,0,1)/day,Math.floor(today/day),query);
  assert(all.length>0, 'Empty result, keeping previous snapshot');
  const ids=new Set(all.map(([,repo,id])=>repo.toLowerCase()+'#'+id));
  assert(ids.size===all.length, 'Overlapping search pages');
  all.sort((a,b)=>Date.parse(b[0])-Date.parse(a[0]) || a[1].localeCompare(b[1],'en') || b[2]-a[2]);
  return all.map(([at,...pr])=>[date(at),...pr]);
}

// Keep titles as text in Markdown. Never interpolate them into workflow commands.
const plain = value => value.replace(/[\\\x60*_~\[\]<>|@&]/g, c=>'&#'+c.charCodeAt(0)+';');
export function render(readme, changes, now=new Date()) {
  const before=readme.split(first), after=readme.split(last);
  assert(before.length===2 && after.length===2 && readme.indexOf(first)<readme.indexOf(last), 'Missing or duplicate README markers');
  const count=changes.length;
  const repos=new Set(changes.map(r=>r[1].toLowerCase())).size;
  const month=now.toLocaleDateString('en-US',{timeZone:'UTC',month:'long',year:'numeric'});
  const line='**['+count+' merged pull request'+(count===1?'':'s')+']('+search+')** across **'+repos+
    ' public '+(repos===1?'repository':'repositories')+'** maintained by others, as of '+month+'.';
  const index = ['# Bharani Kudala — Open source','',line,'',
    'Latest merges first. Dates are in UTC.','',
    ...changes.map(([d,repo,id,title])=>'- '+d+' · ['+repo+' #'+id+'](https://github.com/'+repo+'/pull/'+id+') · '+plain(title)),''];
  return {
    'README.md':before[0]+first+'\n'+line+'\n'+last+after[1],
    'portfolio/contributions.json':'{"version":1,"author":"'+author+'","changes":[\n'+
      changes.map(r=>'  '+JSON.stringify(r)).join(',\n')+'\n]}\n',
    'portfolio/contributions.md':index.join('\n')
  };
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const changes=collect();
  const files=render(readFileSync('README.md','utf8'),changes);
  mkdirSync('portfolio',{recursive:true});
  for(const [path,text] of Object.entries(files)) writeFileSync(path,text);
  console.log('Verified '+changes.length+' merged pull requests in '+new Set(changes.map(r=>r[1].toLowerCase())).size+' repositories.');
}
