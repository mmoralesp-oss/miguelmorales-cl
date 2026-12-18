// Vercel Function del piloto OAN. No contiene claves ni datos privados.
import { timingSafeEqual } from 'node:crypto';

const REGIONS = ['Arica y Parinacota','Tarapacá','Antofagasta','Atacama','Coquimbo','Valparaíso','Metropolitana','O’Higgins','Maule','Ñuble','Biobío','La Araucanía','Los Ríos','Los Lagos','Aysén','Magallanes','Sin determinar'];
const LIMITS = {name:160,region:100,commune:100,producer:150,custodian:150,period:80,kind:100,description:1200,source:400};
const HEADERS = {'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff'};
function reply(payload,status=200,extra={}) {
  return Response.json(payload,{status,headers:{...HEADERS,...extra}});
}
function same(a,b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x=Buffer.from(a),y=Buffer.from(b);
  return x.length===y.length && timingSafeEqual(x,y);
}
function validateData(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.consent!==true) return null;
  const data={consent:true};
  for(const [key,max] of Object.entries(LIMITS)) {
    const val=raw[key]??'';
    if(typeof val!=='string'||val.length>max)return null;
    data[key]=val.trim();
  }
  data.region=data.region.replace(/'/g,'’');
  if(!data.name||!data.description||!REGIONS.includes(data.region))return null;
  return data;
}

export default {
  async fetch(request) {
    if(request.method==='GET') return reply({ok:true,service:'OAN',message:'Servicio disponible. Las operaciones requieren invitación.'});
    if(request.method!=='POST') return reply({ok:false,error:'Método no permitido'},405,{'Allow':'GET, POST'});
    const endpoint=process.env.OAN_SCRIPT_URL, secret=process.env.OAN_SECRET, pilot=process.env.OAN_PILOT_CODE;
    if(!endpoint||!secret||secret.length<32||!pilot||pilot.length<16||pilot===secret||!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(endpoint.trim())) {
      return reply({ok:false,error:'El servicio aún no está configurado.'},503);
    }
    if(!(request.headers.get('content-type')||'').toLowerCase().startsWith('application/json')) return reply({ok:false,error:'Formato no admitido.'},415);
    const origin=request.headers.get('origin');
    if(origin && origin!==new URL(request.url).origin)return reply({ok:false,error:'Origen no autorizado.'},403);
    if(Number(request.headers.get('content-length')||0)>12000)return reply({ok:false,error:'Solicitud demasiado extensa.'},413);
    let body;
    try {
      const raw=await request.text();
      if(raw.length>12000)return reply({ok:false,error:'Solicitud demasiado extensa.'},413);
      body=JSON.parse(raw);
    }catch{return reply({ok:false,error:'Solicitud no válida.'},400);}
    if(!body||typeof body!=='object'||Array.isArray(body))return reply({ok:false,error:'Solicitud no válida.'},400);
    if(!same(body.pilotCode,pilot))return reply({ok:false,error:'Código de invitación incorrecto.'},403);
    if(!['submit','catalog'].includes(body.action))return reply({ok:false,error:'Acción no permitida.'},400);
    const payload={secret,action:body.action};
    if(body.action==='submit'){
      payload.data=validateData(body.data);
      if(!payload.data)return reply({ok:false,error:'Revise los campos obligatorios y la declaración de resguardo.'},400);
    }
    try{
      const upstream=await fetch(endpoint.trim(),{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(payload),redirect:'follow',signal:AbortSignal.timeout(20000),cache:'no-store'
      });
      if(!upstream.ok) return reply({ok:false,error:'No fue posible confirmar la conexión con Google.'},502);
      const result=await upstream.json();
      if(result?.ok!==true) return reply({ok:false,error:'Google no confirmó la operación. Revise la configuración o los datos.'},502);
      if(body.action==='submit'){
        if(typeof result.id!=='string'||!result.id.startsWith('AP-'))return reply({ok:false,error:'No se pudo confirmar el registro.'},502);
        return reply({ok:true,id:result.id});
      }
      if(!Array.isArray(result.records))return reply({ok:false,error:'No se pudo leer el catastro.'},502);
      return reply({ok:true,records:result.records});
    }catch{
      // No registramos cargas, claves ni respuestas de Google.
      return reply({ok:false,error:'No se pudo confirmar la operación. Si era un aporte, consulte al equipo antes de reenviarlo.'},502);
    }
  }
};
