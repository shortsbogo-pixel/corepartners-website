import test from 'node:test';
import assert from 'node:assert/strict';
import { applySearchHeaders } from './worker.js';
function tag(path, host='corepartners.kr', method='GET', status=200, value='noindex') {
  const headers = new Headers({'X-Robots-Tag':value, 'Content-Type':'text/html'});
  applySearchHeaders(headers,new URL('https://'+host+path),method,status);
  return headers.get('X-Robots-Tag');
}
test('public pages and sitemap/robots are indexable',()=>{
  for(const p of ['/','/coupang-plus','/center','/rent','/docs','/store','/about','/robots.txt','/sitemap.xml']) {
    assert.equal(tag(p),null);
    assert.equal(tag(p,'www.corepartners.kr','HEAD'),null);
  }
});
test('admin, internal APIs and privacy are not indexable',()=>{
  for(const p of ['/admin','/admin?key=example','/api/chat','/promo-meta','/privacy','/other']) assert.equal(tag(p),'noindex');
});
test('preview hosts, explicit additional directives, errors and writes remain unchanged',()=>{
  assert.equal(tag('/','preview.workers.dev'),'noindex');
  assert.equal(tag('/','corepartners.kr','GET',200,'noindex, nofollow'),'noindex, nofollow');
  assert.equal(tag('/','corepartners.kr','GET',503),'noindex');
  assert.equal(tag('/','corepartners.kr','POST'),'noindex');
});
