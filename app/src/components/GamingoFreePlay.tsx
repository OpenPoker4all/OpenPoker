// SPDX-License-Identifier: AGPL-3.0-only
import { useState, useEffect, useRef, type CSSProperties } from 'react';
import { marketplaceApi as api } from '../lib/marketplace-api';
import { fallbackArt } from '../lib/gamingoFallback';
import { gamingoReturnRoute, gamingoReturnUrlRoute } from '../lib/gamingoReturn';
import { useApp } from '../lib/store';
import { GoldSurfaceLabel, ProtectedImage } from './BrowserSurface';
import './gamingo-free-play.css';

/** Cover art, laid over a monogram stand-in that shows when a game has no cover or it fails to load. */
function GameArt({id,title,cover}:{id:string;title:string;cover?:string}) {
  const art=fallbackArt(id,title);
  return <span className="gg-art" style={{['--gg-hue' as string]:art.hue} as CSSProperties}>
    <b className="gg-mono" aria-hidden="true">{art.monogram}<small>{title}</small></b>
    {cover?<ProtectedImage src={cover} alt="" loading="lazy" onError={e=>{e.currentTarget.hidden=true}}/>:null}<i aria-hidden="true">▶</i></span>;
}

type DesktopGameBridge = { openGame?: (url: string, title?: string) => Promise<unknown>; closeGame?: () => Promise<unknown> };
const desktopBridge = () => (typeof window !== 'undefined' ? (window as unknown as { ggDesktop?: DesktopGameBridge }).ggDesktop : undefined);

export function GamingoFreePlay({manage=false}:{manage?:boolean}) {
  const [featuredId,setFeaturedId]=useState('');
  const [data,setData]=useState<Awaited<ReturnType<typeof api.freeGamingo>>>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  // `src` frames the game inside OpenPlayers; `blockedOrigin` shows an in-app notice if this domain still awaits supplier embed_origins approval.
  const [game,setGame]=useState({title:'',src:'',blockedOrigin:''});
  const dialog=useRef<HTMLDialogElement>(null);
  const frame=useRef<HTMLIFrameElement>(null);
  const attempt=useRef(0);
  const {navigate}=useApp();
  useEffect(()=>{let active=true; api.freeGamingo().then(d=>{if(active)setData(d)}).catch(()=>{if(active)setError('Could not load Play Money games.')});return ()=>{active=false;attempt.current++;void desktopBridge()?.closeGame?.().catch(()=>{})}},[manage]);
  function close(){
    attempt.current++;
    void desktopBridge()?.closeGame?.().catch(()=>{});
    if(document.fullscreenElement===document.documentElement)void document.exitFullscreen().catch(()=>{});
    dialog.current?.close();
    setGame({title:'',src:'',blockedOrigin:''});
  }
  useEffect(()=>{
    if(!game.src||typeof window==='undefined')return;
    const onMessage=(event:MessageEvent)=>{
      const route=gamingoReturnRoute(event.origin,event.data,window.location.origin);
      if(!route)return;
      close();
      navigate(route);
    };
    window.addEventListener('message',onMessage);
    return ()=>window.removeEventListener('message',onMessage);
  },[game.src,navigate]);
  function handleFrameLoad(){
    if(!game.src||typeof window==='undefined')return;
    try{
      const href=frame.current?.contentWindow?.location?.href;
      if(!href)return;
      const route=gamingoReturnUrlRoute(href,window.location.origin);
      if(!route)return;
      close();
      navigate(route);
    }catch{}
  }
  async function launch(id:string,title:string){
    const player=dialog.current;
    if(!player||player.open)return;
    const current=++attempt.current;
    setGame({title,src:'',blockedOrigin:''});setError('');
    // Enter fullscreen on the tap, then put the modal above it in the browser's top layer.
    if(document.fullscreenEnabled){try{await document.documentElement.requestFullscreen()}catch{/* Use the viewport-sized dialog. */}}
    if(current!==attempt.current || !player.isConnected)return;
    player.showModal();
    try{
      const {embedUrl,launchUrl}=await api.playGamingo(id);
      if(current!==attempt.current)return;
      if(embedUrl){
        setGame({title,src:embedUrl,blockedOrigin:''});
        return;
      }
      if(!launchUrl)throw new Error('Game unavailable.');
      const desktop=desktopBridge();
      if(typeof desktop?.openGame==='function'){
        if(document.fullscreenElement===document.documentElement)void document.exitFullscreen().catch(()=>{});
        player.close();
        setGame({title:'',src:'',blockedOrigin:''});
        const result=await desktop.openGame(launchUrl,title) as {closed?:boolean;returnTo?:string}|undefined;
        if(current===attempt.current&&(result?.returnTo==='/casino'||result?.returnTo==='/cashier'))navigate(result.returnTo);
        return;
      }
      setGame({title,src:'',blockedOrigin:typeof window!=='undefined'?window.location.origin:'this domain'});
    }catch(e){if(current===attempt.current){close();setError(e instanceof Error?e.message:'Game unavailable.');}}
  }
  async function install(){
    if(!data||busy)return;setBusy(true);setError('');
    try{await api.installGamingo(!data.organizerInstalled);setData(await api.freeGamingo());}
    catch(e){setError(e instanceof Error?e.message:'Gamingo is unavailable.');}finally{setBusy(false);}
  }
  if(!data || (manage?!data.canManage:!data.installed))return error?<p role="alert">{error}</p>:null;
  if(manage)return <section><h3>Gamingo · Free Play Money</h3>{data.platformPublished&&<p>The platform operator has enabled free demos for everyone.</p>}<button disabled={busy} onClick={install}>{data.organizerInstalled?'Remove organizer activation':'Add to Play Money for everyone'}</button>{error&&<p role="alert">{error}</p>}</section>;
  const picks = ['cauldron-of-chaos','golden-peaks-of-kunlun','monkey-feast','red-horizon','strata'];
  const rank = (id:string) => picks.includes(id) ? picks.indexOf(id) : picks.length;
  const featured = data.games.filter(g=>g.cover).sort((a,b)=>rank(a.id)-rank(b.id)).slice(0,5);
  const feature = featured.find(game => game.id === featuredId) ?? featured[0];
  return <section className="gg-lobby" aria-label="Gamingo Play Money">
    <header className="gg-hero">
      <ProtectedImage className="gg-hero-art" key={feature?.id} src={feature?.cover ?? '/assets/gamingo/emerald-orbit.webp'} alt="" fetchPriority="high" />
      <div className="gg-hero-copy"><small>Gamingo · Play Money</small>
        <h2 aria-live="polite">
          {featured.length ? featured.map(game => (
            <span key={game.id} aria-hidden={game.id !== feature?.id}>{game.title}</span>
          )) : 'Gamingo'}
        </h2><p>Free games. No deposits or cash prizes.</p>
      {feature&&<button aria-label={'Play featured game: '+feature.title} onClick={()=>launch(feature.id,feature.title)}><GoldSurfaceLabel>▶ Play now</GoldSurfaceLabel></button>}</div>
      {featured.length > 1 && <div className="gg-picks" role="group" aria-label="Choose featured game">
        {featured.map(game => <button key={game.id} aria-label={'Show '+game.title}
          aria-pressed={game.id === feature?.id} onClick={()=>setFeaturedId(game.id)}>
          <ProtectedImage src={game.cover!} alt="" />
        </button>)}
      </div>}
    </header>
    <h3 className="gg-heading">All games <span>{data.games.length}</span></h3>
    {error&&<p role="alert">{error}</p>}
    <ul className="gg-grid">{data.games.map(g=><li key={g.id}><button aria-label={'Play '+g.title} onClick={()=>launch(g.id,g.title)}>
      <GameArt id={g.id} title={g.title} cover={g.cover}/><strong>{g.title}</strong>
    </button></li>)}</ul>{!data.games.length&&<p>No demo games available right now.</p>}
    <dialog className="gg-player" ref={dialog} aria-label={game.title||'Gamingo player'} onCancel={e=>{e.preventDefault();close()}}>
      <header><strong>{game.title}</strong><button onClick={close} aria-label="Close game">✕ Close</button></header>
      {game.src?<iframe ref={frame} src={game.src} title={game.title} onLoad={handleFrameLoad} sandbox="allow-scripts allow-same-origin" allow="fullscreen; autoplay; clipboard-write" allowFullScreen referrerPolicy="origin"/>
        :game.blockedOrigin?<p className="gg-newtab" role="status"><strong>In-app embedding is pending for {game.blockedOrigin}</strong>
          <small>External tabs and redirects are disabled so every game stays inside OpenPlayers. Ask Gamingo to add this domain to the operator’s Embedding origins.</small></p>
        :<p role="status">Opening game…</p>}
    </dialog>
  </section>;
}
