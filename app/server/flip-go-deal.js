import {randomUUID} from 'node:crypto';
import {quoteGoDeal} from './flip-go-icm.js';

// One coordinator per event. Only a settled final table may call beforeHand.
// settle must write all credits atomically and use the offer id for retry safety.
export class GoDeal {
  constructor() {
    this.interested=new Set();
    this.offer=null;
    this.accepted=new Set();
    this.completed=null;
  }
  interest(id,enabled,field) {
    if(this.completed || this.offer || !field.includes(id))throw Error('Deal request unavailable');
    if(enabled)this.interested.add(id);else this.interested.delete(id);
  }
  beforeHand(players,prizes,now) {
    if(this.completed)return false;
    const ids=new Set(players.map(p=>p.id));
    for(const id of this.interested)if(!ids.has(id))this.interested.delete(id);
    if(this.offer){
      if(now>=this.offer.expiresAt || !this.sameStacks(players))this.clear();
      else return true;
    }
    if(players.length<2 || players.length>9 || !players.every(p=>this.interested.has(p.id)))return false;
    this.offer={id:randomUUID(),expiresAt:now+60000,placePrizes:[...prizes],players:players.map(({id,stack})=>({id,stack})),awards:quoteGoDeal(players,prizes)};
    return true;
  }
  sameStacks(players) {
    return players.length===this.offer.players.length && this.offer.players.every(seat=>players.some(p=>p.id===seat.id && p.stack===seat.stack));
  }
  vote(id,offerId,accept,players,now,settle) {
    if(!this.offer || this.offer.id!==offerId || !this.offer.players.some(p=>p.id===id))throw Error('No matching deal offer');
    if(now>=this.offer.expiresAt || !this.sameStacks(players)){this.clear();throw Error('Deal offer expired');}
    if(!accept){this.clear();return false;}
    this.accepted.add(id);
    if(this.accepted.size!==this.offer.players.length)return false;
    settle(this.offer);
    this.completed=this.offer;
    this.clear();
    return true;
  }
  clear(){this.offer=null;this.interested.clear();this.accepted.clear();}
}
