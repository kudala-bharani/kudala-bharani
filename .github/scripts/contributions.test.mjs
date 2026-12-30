import test from 'node:test';
import assert from 'node:assert/strict';
import {collect, render} from './contributions.mjs';

const make=(n,repo='someone/tool',t='2026-12-20T15:00:00Z')=>({
  title:'A change '+n, state:'closed', user:{login:'kudala-bharani'}, number:n,
  pull_request:{merged_at:t}, repository_url:'https://api.github.com/repos/'+repo,
  html_url:'https://github.com/'+repo+'/pull/'+n
});
const response=(items,total_count=items.length)=>({items,total_count,incomplete_results:false});
const sample='Personal text\n<!-- contributions:start -->\nPrevious totals\n<!-- contributions:end -->\nCustom highlights 🛠️\n';

test('Filters public external merges, reads all pages and sorts by merge time',()=>{
  const results=Array.from({length:101},(_,i)=>make(i+1));
  results.push(make(7,'Else/Other','2026-12-20T17:00:00Z'));
  const rows=collect((q,p)=>{
    assert.equal(q,'is:pr author:kudala-bharani is:merged is:public -user:kudala-bharani');
    return response(results.slice((p-1)*100,p*100),102);
  });
  assert.equal(rows.length,102);
  assert.equal(rows[0][1],'Else/Other');
  assert.equal(rows[1][2],101);
  assert.equal(render(sample,rows)['README.md'].includes('**2 public repositories**'),true);
});

test('Searches beyond the 1,000-result API ceiling use separate day ranges',()=>{
  const data=Array.from({length:1001},(_,i)=>make(i+1));
  const rows=collect((q,p)=>{
    if(!q.includes('merged:'))return response([],1001);
    const part=q.includes('merged:2008-01-01')?data.slice(0,500):data.slice(500);
    return response(part.slice((p-1)*100,p*100),part.length);
  });
  assert.equal(rows.length,1001);
});

test('Rejects incomplete, invalid, own-account and duplicate data before writing',()=>{
  for(const result of [
    response([]),response([make(1)],2),{...response([make(1)]),incomplete_results:true},
    response([make(1),make(1)]),response([make(1,'Kudala-Bharani/Demo')]),
    response([make(3,'any/..')]),response([make(1,'someone/tool',null)]),
    response([{...make(1),user:{login:'someone-else'}}]),
    response([{...make(1),html_url:'https://example.org'}]),
    response([{...make(1),state:'open'}])
  ])assert.throws(()=>collect(()=>result));
});

test('Edits only the marked summary. Identical data is a no-op. Titles are inert.',()=>{
  const title='@a [example](url) <img> " <script> *hello*';
  const rows=collect(()=>response([{...make(1),title},make(2,'SomeOne/Tool')]));
  const files=render(sample,rows,new Date('2026-12-31T23:59:59Z'));
  const readme=files['README.md'];
  assert.match(readme,/^Personal text\n<!-- contributions:start -->\n/);
  assert.match(readme,/2 merged pull requests/);
  assert.match(readme,/1 public repository\*\* maintained by others, as of December 2026/);
  assert.match(readme,/<!-- contributions:end -->\nCustom highlights 🛠️\n$/);
  assert.deepEqual(render(readme,rows,new Date('2026-12-01T02:00:00Z')),files);
  assert.doesNotMatch(files['portfolio/contributions.md'],/<img>|<script>|\[example\]|@a/);
  assert.equal(JSON.parse(files['portfolio/contributions.json']).changes.find(row=>row[2]===1)[3],title);
  for(const broken of ['no markers',sample+sample,sample.split('<!--').reverse().join('<!--')])assert.throws(()=>render(broken,rows));
});
