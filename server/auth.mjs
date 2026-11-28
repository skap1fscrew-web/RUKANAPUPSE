import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import bcrypt from 'bcryptjs';
import {ApiError} from './data.mjs';
export const sha = value=>createHash('sha256').update(value).digest('hex');
export const secret=()=>randomBytes(32).toString('base64url');
export function sameSecret(a,b) {if(typeof a!=='string'||typeof b!=='string'||!a||!b)return false;const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);}
export const COOKIE='allplugs_session';
export const sessionCookie=(token,secure=true,maxAge=604800)=>`${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure?'; Secure':''}`;
function cookieToken(request) { const raw=request.headers.get('cookie')||'';return raw.split(';').map(x=>x.trim()).find(x=>x.startsWith(COOKIE+'='))?.slice(COOKIE.length+1)||''; }
export async function rateLimit(pool,key,limit,minutes=15) {
 const {rows}=await pool.query(`insert into app_private.rate_limits(key,attempts,expires_at) values($1,1,now()+$2::integer*interval '1 minute')
 on conflict(key) do update set attempts=case when app_private.rate_limits.expires_at<now() then 1 else app_private.rate_limits.attempts+1 end,
 expires_at=case when app_private.rate_limits.expires_at<now() then excluded.expires_at else app_private.rate_limits.expires_at end returning attempts`,[key,minutes]);
 if(rows[0].attempts>limit)throw new ApiError(429,'Слишком много попыток. Попробуйте позже.');
}
const dummyHash=await bcrypt.hash(randomBytes(32).toString('hex'),12);
export async function login(pool,{email,password},ip) {
 if(typeof email!=='string'||email.length>254||typeof password!=='string'||password.length>256)throw new ApiError(400,'Проверьте e-mail и пароль');
 email=email.trim().toLowerCase();
 await rateLimit(pool,'login-ip:'+sha(ip),40);
 await rateLimit(pool,'login-email:'+sha(email),10);
 const {rows}=await pool.query(`select u.* from app_private.users u join public.allowed_emails a on lower(a.email)=u.email where u.email=$1 and not u.disabled`,[email]);
 const user=rows[0];const valid=await bcrypt.compare(password,user?.password_hash||dummyHash);
 if(!user||!valid)throw new ApiError(401,'Неверный e-mail или пароль.');
 const token=secret(),csrf=secret();
 await pool.query("insert into app_private.sessions(token_hash,user_id,csrf,expires_at) values($1,$2,$3,now()+interval '7 days')",[sha(token),user.id,csrf]);
 return {token,csrf,user:{id:user.id,email:user.email}};
}
export async function session(pool,request) {
 const token=cookieToken(request);if(!token||token.length>256)return null;
 const {rows}=await pool.query(`select u.id,u.email,s.csrf from app_private.sessions s join app_private.users u on u.id=s.user_id
 join public.allowed_emails a on lower(a.email)=u.email where s.token_hash=$1 and s.expires_at>now() and not u.disabled`,[sha(token)]);
 return rows[0]||null;
}
export async function logout(pool,request) {const token=cookieToken(request);if(token)await pool.query('delete from app_private.sessions where token_hash=$1',[sha(token)]);}
export function requireCsrf(request,user) {if(!sameSecret(request.headers.get('x-csrf-token'),user.csrf))throw new ApiError(403,'Обновите страницу и повторите действие');}
export async function requestReset(pool,{email},ip,sendMail,origin) {
 if(typeof email!=='string'||email.length>254)throw new ApiError(400,'Проверьте e-mail');
 email=email.trim().toLowerCase();
 await rateLimit(pool,'reset-ip:'+sha(ip),10,60);await rateLimit(pool,'reset-email:'+sha(email),3,60);
 const {rows}=await pool.query('select u.id from app_private.users u join public.allowed_emails a on lower(a.email)=u.email where u.email=$1 and not u.disabled',[email]);
 if(!rows.length)return;
 const token=secret();await pool.query("insert into app_private.password_resets(token_hash,user_id,expires_at) values($1,$2,now()+interval '30 minutes')",[sha(token),rows[0].id]);
 try {await sendMail({to:email,subject:'Восстановление доступа к AllPlugs',text:`Для смены пароля откройте ${origin}/?reset=${encodeURIComponent(token)}\nСсылка действует 30 минут.`});}
 catch {await pool.query('delete from app_private.password_resets where token_hash=$1',[sha(token)]);throw new ApiError(503,'Не удалось отправить письмо. Повторите позже.');}
}
export async function resetPassword(pool,{token,password},ip) {
 await rateLimit(pool,'reset-confirm:'+sha(ip),20,60);
 if(typeof token!=='string'||token.length>256||typeof password!=='string'||password.length<10||Buffer.byteLength(password)>72)throw new ApiError(400,'Пароль должен содержать от 10 символов и не более 72 байт');
 const hash=await bcrypt.hash(password,12),client=await pool.connect();
 try {
  await client.query('begin');
  const {rows}=await client.query('delete from app_private.password_resets where token_hash=$1 and expires_at>now() returning user_id',[sha(token)]);
  if(!rows.length)throw new ApiError(400,'Ссылка недействительна или устарела');
  await client.query('update app_private.users set password_hash=$1 where id=$2',[hash,rows[0].user_id]);
  await client.query('delete from app_private.sessions where user_id=$1',[rows[0].user_id]);
  await client.query('delete from app_private.password_resets where user_id=$1',[rows[0].user_id]);
  await client.query('commit');
 }catch(e){await client.query('rollback');throw e;}finally{client.release();}
}
