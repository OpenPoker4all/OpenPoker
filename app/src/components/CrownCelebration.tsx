import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CrownCertificate } from '../lib/api';
import './champion.css';

export const crownDate = (start: string) => new Date(start).toLocaleDateString('en-GB', {
  timeZone: 'Europe/Bucharest', day: 'numeric', month: 'long', year: 'numeric',
});

async function drawAward(canvas: HTMLCanvasElement, title: CrownCertificate) {
  const ctx = canvas.getContext('2d')!;
  const glow = ctx.createRadialGradient(540,265,30,540,265,730);
  glow.addColorStop(0,'#71441a'); glow.addColorStop(.42,'#251706'); glow.addColorStop(1,'#090807');
  ctx.fillStyle = glow;
  ctx.fillRect(0,0,1080,1350);
  const gold = ctx.createLinearGradient(0,0,1080,1350);
  ['#98672c','#ffdf85','#fff2c2','#bc8038','#ffdf88'].forEach((color,i)=>gold.addColorStop(i/4,color));
  ctx.strokeStyle = gold;
  ctx.lineWidth = 4;
  ctx.strokeRect(32,32,1016,1286);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(48,48,984,1254);
  for (let i=0;i<116;i++) {
    ctx.fillStyle = i%3 ? '#ffda8844' : '#fbc56a99';
    ctx.beginPath(); ctx.arc(65+(i*431)%949,65+(i*i*73)%340,1+i%4,0,Math.PI*2); ctx.fill();
  }
  ctx.textAlign='center';
  const line = (value:string,y:number,font:string,color:string|CanvasGradient=gold) => {
    ctx.fillStyle=color; ctx.font=font; ctx.fillText(value,540,y,900);
  };
  line('O P E N P L A Y E R S',127,'bold 33px sans-serif');
  const crown = new Image();
  crown.src='/assets/ui/emblems/emblem-crown.webp';
  try { await crown.decode(); ctx.drawImage(crown,410,158,260,260); }
  catch { line('♛',368,'220px serif'); }
  line('Sunday Crown',527,'bold 118px Georgia, serif');
  line('C H A M P I O N',617,'bold 50px sans-serif');
  ctx.fillStyle=gold; ctx.fillRect(315,680,450,2);
  line('FIRST PLACE  •  NO-LIMIT HOLD’EM',776,'bold 32px sans-serif','#dfc8a4');
  line(title.nick,907,'bold 96px Georgia, serif','#fff2cf');
  line(title.club,1005,'48px Georgia, serif');
  line(crownDate(title.start),1081,'38px sans-serif','#f0dec4');
  ctx.fillStyle=gold; ctx.fillRect(315,1150,450,2);
  line('OPENPLAYERS.LIVE    /    PLAY MONEY',1241,'bold 30px sans-serif');
  return new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob ? resolve(blob) : reject(), 'image/png'));
}

export function CrownCelebration({certificate,close,atTable=false}: {
  certificate:CrownCertificate; close:()=>void; atTable?:boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [file,setFile] = useState<File>();
  const [notice,setNotice] = useState('');
  useEffect(()=>{
    const modal = dialog.current!;
    modal.showModal();
    return ()=>modal.close();
  },[]);
  useEffect(()=>{
    let active = true;
    const target = canvas.current!;
    drawAward(target,certificate).then(blob=>{
      if(active) setFile(new File([blob],'Sunday-Crown-'+certificate.start.slice(0,10)+'.png',{type:'image/png'}));
    }).catch(()=>{ if(active) setNotice('Could not prepare the image. Reopen it from your profile.'); });
    return ()=>{ active=false; };
  },[certificate]);
  const save = () => {
    if (!file) return;
    const link=document.createElement('a');
    link.href=URL.createObjectURL(file); link.download=file.name;
    link.click(); setTimeout(()=>URL.revokeObjectURL(link.href),60000);
  };
  const share = async () => {
    if (!file) return;
    try { await navigator.share({files:[file],title:'Sunday Crown Champion'}); }
    catch (e) { if ((e as Error).name !== 'AbortError') setNotice('Sharing unavailable. Save the PNG to share it later.'); }
  };
  return createPortal(<dialog className="sc-victory" ref={dialog} onCancel={e=>{ e.preventDefault(); close(); }} aria-label="Sunday Crown victory">
    <div className="sc-stage">
      <h2>{atTable ? 'You won Sunday Crown!' : 'Your winning moment'}</h2>
      <canvas ref={canvas} width="1080" height="1350" role="img"
        aria-label={`Sunday Crown Champion, ${certificate.nick}, ${certificate.club}, ${crownDate(certificate.start)}, Play Money`} />
      <div className="sc-actions">
        {file && navigator.canShare?.({files:[file]}) && <button className="btn btn-gold" onClick={share}>Share certificate</button>}
        <button className="btn btn-dark" disabled={!file} onClick={save}>Save PNG</button>
      </div>
      {notice && <p role="status">{notice}</p>}
      <button className="btn btn-ghost" onClick={close}>{atTable ? 'Back to lobby' : 'Back to profile'}</button>
    </div>
  </dialog>,document.body);
}
