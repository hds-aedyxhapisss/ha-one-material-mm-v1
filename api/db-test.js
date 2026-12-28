import { makeHandler } from '../lib/connection.js';
export const GET=makeHandler();
export async function POST(){return new Response(JSON.stringify({success:false,code:'METHOD_NOT_ALLOWED',message:'GET only. No record is written.'}),{status:405,headers:{'Content-Type':'application/json','Cache-Control':'no-store',Allow:'GET'}})}
