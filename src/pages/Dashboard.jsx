import React, {useState} from 'react';
import VendorWorkflow from '@/components/VendorWorkflowSimplificado';
import ManageAcceptances from '@/components/ManageAcceptances';

export default function Dashboard(){
 const [manage,setManage]=useState(false);
 const [revision,setRevision]=useState(0);
 const [recreate,setRecreate]=useState('');
 const [reissueMode,setReissueMode]=useState(null);
 return <main className="min-h-screen bg-slate-50 p-4 sm:p-6">
  <div className="max-w-5xl mx-auto">
   <header className="mb-6"><h1 className="text-3xl font-bold text-slate-900">ACEITE DRAFER</h1><p className="text-slate-600">Consulte, confirme e envie o pedido para assinatura.</p></header>
   {!manage&&<button onClick={()=>setManage(true)} className="mb-4 bg-blue-700 hover:bg-blue-800 text-white font-semibold rounded-lg px-5 py-3">Gerenciar termos</button>}
   {manage?<ManageAcceptances onBack={(number,mode)=>{
    setRecreate(number==null?'':String(number));
    setReissueMode(mode??null);
    setRevision(v=>v+1);
    setManage(false);
   }}/>:<VendorWorkflow key={revision} initialNumber={recreate} reissueMode={reissueMode} resetOnMount={revision>0}/>}
  </div>
 </main>;
}
