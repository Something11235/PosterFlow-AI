import {useRef, useState} from 'react';
import {ExternalLink, LoaderCircle, Search} from 'lucide-react';
import {chatRequest} from '../lib/aiChat';
import {displayCredits} from '../lib/credits';
import {excerpt, publicLink} from '../lib/webReference';
import {readSearchReply, searchFailure, searchModel} from '../lib/webSearch';
import {textBalanceMessage, tokenBillingHint} from '../lib/textBilling';

export function WebSources({sources, openPage}) {
  if (!sources?.length) return null;
  return <details className="pf-search-sources" open={!!openPage}>
    <summary>联网来源 · {sources.length}</summary>
    {sources.map(s=>{
      let url;
      try {url=publicLink(s.url);} catch {return null;}
      return <div key={url}>
        <a href={url} target="_blank" rel="noopener noreferrer" title={url}>
          <span>{s.title || new URL(url).hostname}</span><ExternalLink size={13}/>
          <small>{s.cited?'引用':'检索'} · {new URL(url).hostname}</small>
        </a>
        {openPage && <button type="button" onClick={()=>openPage(url)}>读取网页</button>}
      </div>;
    })}
  </details>;
}

export function SearchPanel({value, headers, session, signedIn, onChange, maxLength, plain, disabled, imageOnly, close, openPage, working, setWorking}) {
  const [query,setQuery]=useState(()=>excerpt(value.trim(),500));
  const [summary,setSummary]=useState('');
  const [result,setResult]=useState(null);
  const [error,setError]=useState('');
  const [pending,setPending]=useState('');
  const lock=useRef(false);
  const [cite,setCite]=useState(!plain);
  const prefix=value.trim()?value.trimEnd()+'\n\n':'';
  const attribution=cite && result ? '\n来源：'+result.sources.slice(0,3).map(s=>s.url).join('\n')+'\n【联网参考结束】' : '';
  const next=prefix+(cite?'【联网参考】\n':'')+summary.trim()+attribution;
  const over=maxLength && next.length>maxLength;

  async function search() {
    if (!signedIn || lock.current || !query.trim() || disabled) return;
    const id=pending || crypto.randomUUID();
    lock.current=true;
    if (!pending) {setResult(null);setSummary('');}
    setWorking(true);setError('');
    try {
      const answer=await chatRequest(headers,id,pending?null:{
        model:searchModel, web_search:'reference', messages:[{role:'user', content:query.trim()}]
      },()=>{});
      if (answer.status==='succeeded') {
        setPending('');
        if (!answer.reply) {setError('搜索结果已过期。');return;}
        if (answer.balance_exhausted) setError(textBalanceMessage("AI_CHAT_BALANCE_EXHAUSTED") + " 仅显示已返回的部分摘要。");
        const data=readSearchReply(answer.reply, answer.balance_exhausted === true);
        setResult({...data,charge:answer.billing?.charged_credits});
        setSummary(data.text);
      } else if (answer.status==='failed') {
        setPending('');setError(searchFailure(answer));
      } else {
        setPending(id);setError('搜索仍在进行，请稍后查询原任务。');
      }
    } catch(e) {
      if (textBalanceMessage(e.code)) {setPending('');setError(searchFailure(e));return;}
      setPending(e.rejected && (!pending || e.code==='AI_CHAT_NOT_FOUND') ? '' : id);
      setError(e.rejected?e.message:'结果暂未确认，请查询原任务，不会重复搜索。');
    } finally {
      lock.current=false;setWorking(false);
      Promise.resolve(session.refresh?.()).catch(()=>{});
    }
  }

  return <>
    <section>
      <label htmlFor="pf-search-query">想查什么？</label>
      <div className="pf-web-row">
        <input id="pf-search-query" type="search" autoComplete="off" maxLength={500} value={query}
          placeholder="输入问题或关键词，无需网址" disabled={working || !!pending}
          onChange={e=>{setQuery(e.target.value);setResult(null);setSummary('');setError('');}}
          onKeyDown={e=>{if(e.key==='Enter' && !e.nativeEvent.isComposing){e.preventDefault();void search();}}}/>
        <button type="button" className="pf-web-primary" disabled={!signedIn||working||!query.trim()||disabled} onClick={search}>
          {working?<LoaderCircle size={15} className="animate-spin"/>:<Search size={15}/>}{pending?'查询原任务':working?'搜索中':'搜索'}
        </button>
      </div>
      {!signedIn ? <p>请先登录再联网搜索。{session.login && <button type="button" onClick={()=>{close();session.login();}}>登录账户</button>}</p> :
        <p>使用平台 GPT-6.3 Astra 单独搜索，{tokenBillingHint}。仅发送上方内容，请勿填写隐私信息。{value.length>500?'已预填前 500 字，可自行调整。':''}</p>}
      {working && <p role="status">正在搜索并整理公开资料，请稍候…</p>}
      {error && <div role="alert" className="pf-web-alert">{error}</div>}
      {result && <>
        <div className="pf-web-title"><strong>搜索摘要</strong><span>本次搜索 {displayCredits(result.charge)} 积分</span></div>
        {imageOnly?<p>{summary}</p>:<>
          <textarea aria-label="搜索摘要" value={summary} onChange={e=>setSummary(e.target.value)} rows={6}/>
          <label><input type="checkbox" checked={cite} onChange={e=>setCite(e.target.checked)}/>附上来源链接</label>
          {over && <p className="pf-web-alert">超出输入框上限 {next.length-maxLength} 字符，请精简摘要或取消附上来源。</p>}
        </>}
        <WebSources sources={result.sources} openPage={openPage}/>
      </>}
    </section>
    <footer>
      <span>{imageOnly?'从来源读取网页后选择参考图。':'可编辑摘要，核对来源后再插入。'}</span>
      <button type="button" disabled={working} onClick={close}>关闭</button>
      {!imageOnly && <button type="button" className="pf-web-primary" disabled={working || !!pending || !result || !summary.trim() || over || disabled}
        onClick={()=>{onChange(next);close();}}>插入摘要</button>}
    </footer>
  </>;
}
