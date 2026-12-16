import React, { useState } from 'react';

const whatsappNumber=value=>{
 const digits=value.replace(/\D/g,'');
 return /^[1-9][0-9][2-9][0-9]{7,8}$/.test(digits)?'55'+digits:
 /^55[1-9][0-9][2-9][0-9]{7,8}$/.test(digits)?digits:'';
};

export default function CustomerWhatsApp({ order, link }) {
 const registeredPhone=String(order?.cliente?.telefone||order?.telefoneCliente||'');
 const [phone,setPhone]=useState(registeredPhone);
 const [confirmed,setConfirmed]=useState(false);
 const number=whatsappNumber(phone);
 return <div className="flex flex-col gap-2 text-sm">
  {registeredPhone&&<p>Telefone do cadastro SIC: {registeredPhone}</p>}
  <label className="flex flex-col gap-1">WhatsApp do cliente (DDD + número)
   <input type="tel" autoComplete="off" className="border rounded px-3 py-2" value={phone} maxLength={24}
    onChange={event=>{setPhone(event.target.value);setConfirmed(false);}}/>
  </label>
  <label className="flex items-start gap-2">
   <input type="checkbox" checked={confirmed} disabled={!number} onChange={event=>setConfirmed(event.target.checked)}/>
   Conferi que este é o WhatsApp correto do cliente
  </label>
  <button type="button" disabled={!link||!number||!confirmed} className="border rounded px-3 py-2 self-start disabled:opacity-50"
   onClick={()=>window.open('https://wa.me/'+number+'?text='+encodeURIComponent('Confira e assine seu pedido DRAFER: '+link),'_blank','noopener,noreferrer')}>WhatsApp</button>
 </div>;
}
