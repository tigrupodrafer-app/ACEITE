'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {createHash,randomBytes}=require('node:crypto');
const backend=path.resolve(__dirname,'../netlify/functions/_lib/backend.cjs');
const id='11111111-1111-4111-8111-111111111111';
function handler(name,db){
 const file=path.resolve(__dirname,'../netlify/functions/'+name+'.cjs');
 const original=require.cache[backend];
 require.cache[backend]={id:backend,filename:backend,loaded:true,exports:{
  respond:(statusCode,data)=>({statusCode,body:JSON.stringify(data)}),
  requireStaff:async()=>({authUser:{id},member:{role:'admin'}}),
  supabaseFetch:db,sha256:()=> 'f'.repeat(64),
  getSecretConfig:()=>({url:'https://test.example.invalid',key:'mock'}),
  onlyMethod:(e,m)=>{if(e.httpMethod!==m)throw Object.assign(new Error('Method not allowed'),{statusCode:405})},
  handleError:e=>({statusCode:e.statusCode||500,body:JSON.stringify({error:e.message})})
 }};
 delete require.cache[file];
 try{return require(file).handler}finally{
  delete require.cache[file];
  if(original)require.cache[backend]=original;else delete require.cache[backend];
 }
}
const post=body=>({httpMethod:'POST',body:JSON.stringify(body),headers:{authorization:'Bearer mock'}});
test('ativacao rejeita espelho incompleto sem mutar banco',async()=>{
 let writes=0;
 const h=handler('activate-acceptance',async(url,opts)=>{
  if(opts?.method&&opts.method!=='GET')writes++;
  if(url.includes('aceite_orders'))return [{id,status:'rascunho',origin:'SIC_SUPRASYS',details:{draftOnly:true},sic_order_number:352488,sic_company_id:1,order_snapshot:{pedidoCompleto:{numero:352488,empresa:1,liberado:'S',cliente:{nome:'Teste'},valores:{total:100}},itens:[],validacao:{valido:true,somaItens:100}}}];
  throw Error('Unexpected '+url);
 });
 const r=await h(post({orderId:id,confirmed:true}));
 assert.equal(r.statusCode,409);assert.equal(writes,0);
});
test('ativacao usa RPC atomica e nao PATCH direto',async()=>{
 const urls=[];
 const order={id,status:'rascunho',origin:'SIC_SUPRASYS',details:{draftOnly:true},sic_order_number:352488,sic_company_id:1,order_snapshot:{pedidoCompleto:{numero:352488,empresa:1,liberado:'S',cliente:{nome:'Cliente Teste'},nomeEmpresa:'Drafer',tipoVenda:'Venda',localEntrega:'Endereco',valores:{subtotal:100,total:100}},itens:[{descricao:'Produto',valorTotal:100}],validacao:{valido:true,somaItens:100}}};
 const h=handler('activate-acceptance',async(url,opts)=>{
  urls.push(url);
  if(url.includes('aceite_orders'))return [order];
  if(url.includes('aceite_audit_events'))return [{actor_id:id,metadata:{manualReview:true,sourceRequestId:'',snapshotSha256:createHash('sha256').update(JSON.stringify(order.order_snapshot)).digest('hex'),snapshotRevision:1,deliveryAddress:'Endereco',deliverySelection:{origem:'ARQCAD'},selectedAddress:'Endereco',companyId:1,orderNumber:352488}}];
  if(url.includes('aceite_legal_versions'))return [{id}];
  if(url.includes('rpc/aceite_ativar_pedido_atomico'))return {activated:true};
  throw Error('Unexpected '+url);
 });
 const r=await h(post({orderId:id,confirmed:true}));
 assert.equal(r.statusCode,200,r.body);
 assert.equal(urls.filter(x=>x.includes('/rpc/')).length,1);
 assert.equal(urls.some(x=>x.includes('aceite_audit_events')),true);
});
const legacyTerm=require('../src/lib/legalTermLegacy.json');
const legacyHash=createHash('sha256').update(JSON.stringify(legacyTerm)).digest('hex');
const legacyFields={legalVersion:legacyTerm.version,legalSha256:legacyHash};

test('link nao e emitido sem homologacao juridica',async()=>{
 let writes=0;
 const order={id,origin:'SIC_SUPRASYS',status:'aguardando_aceite_pedido',
  details:{...legacyFields,draftOnly:false,legalDocumentApproved:true,eligibilityApproved:true,mirrorComplete:true},
  sic_order_number:352488,sic_company_id:1,order_snapshot:{pedidoCompleto:{numero:352488,empresa:1,liberado:'S'},itens:[{descricao:'Produto'}],validacao:{valido:true}}};
 const h=handler('issue-acceptance-link',async(url,opts)=>{
  if(opts?.method==='POST')writes++;
  if(url.includes('aceite_orders'))return [order];
  if(url.includes('aceite_legal_versions'))return [];
  throw Error('Unexpected '+url);
 });
 const r=await h(post({orderId:id}));
 assert.equal(r.statusCode,409);assert.equal(writes,0);
});
test('link homologado usa RPC de emissao atomica',async()=>{
 const calls=[];
 const order={id,origin:'SIC_SUPRASYS',status:'aguardando_aceite_pedido',
  details:{...legacyFields,draftOnly:false,legalDocumentApproved:true,eligibilityApproved:true,mirrorComplete:true},
  sic_order_number:352488,sic_company_id:1,order_snapshot:{pedidoCompleto:{numero:352488,empresa:1,liberado:'S'},itens:[{descricao:'Produto'}],validacao:{valido:true}}};
 const h=handler('issue-acceptance-link',async(url,opts)=>{
  calls.push(url);
  if(url.includes('aceite_orders'))return [order];
  if(url.includes('aceite_legal_versions'))return [{id}];
  if(url.includes('aceite_tokens?'))return [];
  if(url.includes('rpc/aceite_emitir_token_atomico'))return {issued:true};
  throw Error('Unexpected '+url);
 });
 const previous=process.env.ACCEPTANCE_LINK_ENCRYPTION_KEY;
 process.env.ACCEPTANCE_LINK_ENCRYPTION_KEY=randomBytes(32).toString('base64');
 let r;try{r=await h(post({orderId:id}));}finally{if(previous===undefined)delete process.env.ACCEPTANCE_LINK_ENCRYPTION_KEY;else process.env.ACCEPTANCE_LINK_ENCRYPTION_KEY=previous;}
 assert.equal(r.statusCode,201,r.body);
 assert.match(JSON.parse(r.body).relativeUrl,/^\/AssinarAceite\?token=[a-f0-9]{64}$/);
 assert.equal(calls.filter(x=>x.includes('/rpc/')).length,1);
});
test('encaminhamento sem documento assinado e bloqueado',async()=>{
 const h=handler('production-handoff',async(url)=>{
  if(url.includes('aceite_orders'))return [{id,origin:'SIC_SUPRASYS',status:'aguardando_aceite_pedido'}];
  return [];
 });
 const r=await h(post({orderId:id,confirmed:true}));
 assert.equal(r.statusCode,409);
});
test('encaminhamento exige confirmacao expressa',async()=>{
 const h=handler('production-handoff',async()=>{throw Error('DB should not be called')});
 const r=await h(post({orderId:id,confirmed:false}));
 assert.equal(r.statusCode,422);
});

for(const useLegacy of [false,true])test('fluxo web V2 preserva o termo '+(useLegacy?'original':'novo'),async t=>{
 const flag=process.env.ACCEPTANCE_V2_ENABLED;
 const key=process.env.ACCEPTANCE_LINK_ENCRYPTION_KEY;
 t.after(()=>{
  if(flag===undefined)delete process.env.ACCEPTANCE_V2_ENABLED;else process.env.ACCEPTANCE_V2_ENABLED=flag;
  if(key===undefined)delete process.env.ACCEPTANCE_LINK_ENCRYPTION_KEY;else process.env.ACCEPTANCE_LINK_ENCRYPTION_KEY=key;
 });
 const legal=useLegacy?legacyTerm:require('../src/lib/legalTermRevised.json');
 const legalHash=createHash('sha256').update(JSON.stringify(legal)).digest('hex');
 const item={item:1,descricao:'Telha',valorTotal:530.10,valorTotalEfetivo:551.41};
 const snapshot={sourceRequestId:id,pedidoCompleto:{numero:350980,empresa:6,liberado:'S',
  nomeEmpresa:'Drafer',tipoVenda:'Venda',cliente:{nome:'Cliente Teste'},
  valores:{subtotal:530.10,total:551.41,totalEfetivo:551.41},itens:[item],
  cobranca:{parcelas:[{PARCELA:1,VALOR:551.41}]},enderecoEntregaResolucao:{
   status:'VINCULADO_AO_PEDIDO',confirmado:true,fonte:'ARQCADEND',
   dados:{logradouro:'Rua Teste',cidade:'Osvaldo Cruz',uf:'SP'},
   candidatos:[{origem:'ARQCADEND',dados:{logradouro:'Rua Teste',cidade:'Osvaldo Cruz',uf:'SP'}}],
  },observacoes:{texto:null},
  pcp:{interno:true}},itens:[item],validacao:{valido:true,financeiroV2:true,
  identidadeConferida:true,itensConferem:true,parcelasConferem:true,aptoParaAceite:false,pendencias:[]}};
 const order={id,created_by:id,status:'rascunho',origin:'SIC_SUPRASYS',order_number:'350980',
  sic_order_number:350980,sic_company_id:6,order_snapshot:snapshot,details:{draftOnly:true}};
 let token,acceptance,document,uploads=0;
 const stored=new Map();
 const upload=t.mock.method(globalThis,'fetch',async (url,options)=>{
  assert.ok(url.startsWith('https://test.example.invalid/storage/v1/object/aceite-privado/'));
  if(options.method==='POST'){
   assert.equal(options.headers['x-upsert'],'false');
   assert.equal(stored.has(url),false);
   stored.set(url,Buffer.from(options.body));
   if(url.includes('/signatures/'))uploads++;
   return {ok:true};
  }
  const bytes=stored.get(url);
  return bytes?new Response(bytes):new Response(null,{status:404});
 });
 const db=async (url,opts)=>{
  if(url.includes('/aceite_orders?'))return [order];
  if(url.includes('/aceite_legal_versions?'))return [{id}];
  if(url.includes('/aceite_audit_events?'))return [{actor_id:id,metadata:{manualReview:true,
   sourceRequestId:id,snapshotSha256:createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'),
   snapshotRevision:1,deliveryAddress:'',selectedAddress:'Rua Teste, Osvaldo Cruz, SP',deliverySelection:{origem:'V2'},
   companyId:6,orderNumber:350980}}];
  if(url.endsWith('/aceite_ativar_pedido_atomico')){
   assert.equal(opts.body.p_actor_id,id);
   order.status='aguardando_aceite_pedido';
   Object.assign(order.details,{draftOnly:false,eligibilityApproved:true,legalDocumentApproved:true,
    mirrorComplete:true,acceptanceEnabled:true,verifiedBy:id,deliveryAddress:'Rua Teste, Osvaldo Cruz, SP',
    legalVersion:legal.version,legalSha256:legalHash});
   return {activated:true,acceptanceEnabled:true};
  }
  if(url.endsWith('/aceite_emitir_token_atomico')){
   assert.equal(opts.body.p_owner,id);
   token={id,order_id:id,level:1,expires_at:opts.body.p_expires_at,v2_snapshot:snapshot,
    v2_delivery_address:'Rua Teste, Osvaldo Cruz, SP',v2_snapshot_revision:'1',v2_legal_sha256:legalHash};
   return {issued:true};
  }
  if(url.includes('/aceite_tokens?'))return token?[token]:[];
  if(url.includes('/aceite_acceptances?'))return acceptance?[acceptance]:[];
  if(url.includes('/aceite_generated_documents?')){
   if(opts?.method==='POST')document={id,...opts.body};
   return document?[document]:[];
  }
  if(url.endsWith('/aceite_confirmar_assinatura')){
   assert.equal(opts.body.p_legal_sha256,legalHash);
   assert.equal(opts.body.p_signature_path,'signatures/'+id+'/'+id+'.png');
   token.used_at=new Date().toISOString();
   acceptance={id,signer_name:opts.body.p_signer_name,signature_storage_path:opts.body.p_signature_path,
    signature_sha256:opts.body.p_signature_sha256,legal_text_sha256:legalHash,
    accepted_at:token.used_at,checklist:opts.body.p_checklist};
   order.details.signedV2Evidence={acceptanceId:id,snapshot:structuredClone(snapshot),
    legalSha256:legalHash,deliveryAddress:token.v2_delivery_address,snapshotRevision:'1'};
   return {acceptance_id:id,accepted_at:token.used_at};
  }
  throw Error('Unexpected '+url);
 };
 const activate=handler('activate-acceptance',db);
 delete process.env.ACCEPTANCE_V2_ENABLED;
 assert.equal((await activate(post({orderId:id,confirmed:true}))).statusCode,409);
 process.env.ACCEPTANCE_V2_ENABLED='true';
 process.env.ACCEPTANCE_LINK_ENCRYPTION_KEY=randomBytes(32).toString('base64');
 const activated=await activate(post({orderId:id,confirmed:true}));
 assert.equal(activated.statusCode,200,activated.body);
 const issue=handler('issue-acceptance-link',db);
 const confirmedAddress=order.details.deliveryAddress;
 order.details.deliveryAddress='Rua Divergente, Osvaldo Cruz, SP';
 const blocked=await issue(post({orderId:id}));
 assert.equal(blocked.statusCode,409,blocked.body);
 assert.equal(JSON.parse(blocked.body).error,'Endereço divergente do cadastrado no pedido');
 assert.equal(token,undefined);
 order.details.deliveryAddress=confirmedAddress;
 const created=await issue(post({orderId:id}));
 assert.equal(created.statusCode,201,created.body);
 const raw=JSON.parse(created.body).token;
 const publicOrder=handler('public-order',db);
 const get={httpMethod:'GET',queryStringParameters:{token:raw}};
 const published=await publicOrder(get);
 assert.equal(published.statusCode,200,published.body);
 const {order:publicResult}=JSON.parse(published.body);
 assert.equal(publicResult.signingEnabled,true);
 assert.deepEqual(publicResult.legalTerm,legal);
 assert.equal(publicResult.mirror.totals.total,551.41);
 assert.equal(publicResult.mirror.installments[0].amount,551.41);
 assert.equal(publicResult.mirror.order.deliveryAddress,'Rua Teste, Osvaldo Cruz, SP');
 assert.equal(publicResult.mirror.pcp,undefined);
 const {crc32,deflateSync}=require('node:zlib');
 const pngChunk=(type,data)=>{
  const payload=Buffer.concat([Buffer.from(type),data]);
  const length=Buffer.alloc(4),checksum=Buffer.alloc(4);
  length.writeUInt32BE(data.length);checksum.writeUInt32BE(crc32(payload));
  return Buffer.concat([length,payload,checksum]);
 };
 const header=Buffer.alloc(13);
 header.writeUInt32BE(100);header.writeUInt32BE(40,4);header[8]=8;
 const pixels=Buffer.alloc(4040);
 for(let y=0;y<40;y++)pixels.fill(255,y*101+1,(y+1)*101);
 const signature=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),
  pngChunk('IHDR',header),pngChunk('tEXt',Buffer.from('Comment\0'+'synthetic '.repeat(40))),
  pngChunk('IDAT',deflateSync(pixels)),pngChunk('IEND',Buffer.alloc(0))]);
 const sign=handler('confirm-acceptance',db);
 const signEvent=post({token:raw,signerName:'Cliente Teste',signature:'data:image/png;base64,'+signature.toString('base64'),
  consents:{conferenciaPedido:true,condicoesFornecimentoGarantia:true,concordanciaAutorizacao:true}});
 token.v2_snapshot_revision='2';
 assert.equal((await publicOrder(get)).statusCode,404);
 assert.equal((await sign(signEvent)).statusCode,409);
 assert.equal(uploads,0);
 token.v2_snapshot_revision='1';
 const signed=await sign(signEvent);
 assert.equal(signed.statusCode,201,signed.body);
 assert.equal((await sign(signEvent)).statusCode,404);
 assert.equal(upload.mock.callCount(),1);

 const pdf=handler('signed-acceptance-document',db);
 order.details.signedV2Evidence.snapshot.pedidoCompleto.valores.total=530.10;
 assert.equal((await pdf(post({orderId:id}))).statusCode,409);
 order.details.signedV2Evidence.snapshot=structuredClone(snapshot);
 const rendered=await pdf(post({orderId:id}));
 assert.equal(rendered.statusCode,201,rendered.body);
 const downloaded=await pdf({httpMethod:'GET',queryStringParameters:{orderId:id}});
 assert.equal(downloaded.statusCode,200,downloaded.body);
 const bytes=Buffer.from(downloaded.body,'base64');
 assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
 assert.equal(createHash('sha256').update(bytes).digest('hex'),JSON.parse(rendered.body).sha256);
});
