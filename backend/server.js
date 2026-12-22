const {emitirSunat,emitirNotaCredito}=require('./sunat');
const crypto=require('crypto');
const express = require('express');
const mysql = require('mysql2/promise');
const cors = require('cors');
const path = require('path');
require('dotenv').config({ path: __dirname + '/.env' });
const app = express();
app.get('/ping',(req,res)=>res.send('despierto'));
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));
const pool = mysql.createPool({
  host: process.env.DB_HOST, user: process.env.DB_USER,
  password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
  port: process.env.DB_PORT || 3306, waitForConnections: true,
  connectionLimit: 4, queueLimit: 0, allowPublicKeyRetrieval: true
});
const DUENO_EMAIL = 'admin@bachstore.com';
function hashClave(p){let s=crypto.randomBytes(16).toString('hex');return 'scrypt$'+s+'$'+crypto.scryptSync(String(p),s,64).toString('hex')}
function verificarClave(p,g){if(!String(g).startsWith('scrypt$'))return String(p)===String(g);let[,s,h]=g.split('$');return crypto.timingSafeEqual(Buffer.from(h,'hex'),crypto.scryptSync(String(p),s,64))}
function crearToken(n){let p=n.id+'|'+n.email+'|'+(Date.now()+30*24*3600*1000);return Buffer.from(p).toString('base64url')+'.'+crypto.createHmac('sha256',process.env.DB_PASSWORD||'bach').update(p).digest('base64url')}
function leerToken(t){try{let[p,s]=String(t).split('.');p=Buffer.from(p,'base64url').toString();if(crypto.createHmac('sha256',process.env.DB_PASSWORD||'bach').update(p).digest('base64url')!==s)return null;let[id,email,exp]=p.split('|');if(Date.now()>Number(exp))return null;return{id:Number(id),email}}catch(e){return null}}
app.use('/api',(req,res,next)=>{
 if(req.path==='/login'||(req.path==='/negocios'&&req.method==='POST')||(req.method==='GET'&&/^\/ventas\/\d+$/.test(req.path)))return next();
 let u=leerToken((req.headers.authorization||'').replace('Bearer ',''));
 if(!u)return res.status(401).json({error:'Sesión vencida, entra otra vez'});
 req.usuario=u;
 let nid=req.query.negocio_id||(req.body&&req.body.negocio_id);
 if(u.email.toLowerCase()!==DUENO_EMAIL&&nid&&Number(nid)!==u.id)return res.status(403).json({error:'No es tu negocio'});
 let m=req.path.match(/^\/negocios\/(\d+)\//);
 if(u.email.toLowerCase()!==DUENO_EMAIL&&m&&Number(m[1])!==u.id)return res.status(403).json({error:'No es tu negocio'});
 next();
});
pool.query("ALTER TABLE negocios MODIFY password VARCHAR(255)").catch(()=>{});
pool.query("ALTER TABLE categorias ADD COLUMN padre_id INT NULL").catch(()=>{});
// ===== MARCAS =====
async function crearMarcas(){
 try{
  await pool.query("CREATE TABLE IF NOT EXISTS marcas (id INT AUTO_INCREMENT PRIMARY KEY,nombre VARCHAR(100),negocio_id INT,activo TINYINT DEFAULT 1)");
  try{await pool.query("ALTER TABLE productos ADD COLUMN marca_id INT NULL")}catch(e){}
  console.log('✅ Marcas listas');
 }catch(e){console.log(e.message)}
}
crearMarcas();
async function crearColumnasPlan(){
  const columnas = [
    "ALTER TABLE negocios ADD COLUMN plan_precio DECIMAL(10,2) DEFAULT 30",
    "ALTER TABLE negocios ADD COLUMN plan_vence DATE NULL",
    "ALTER TABLE negocios ADD COLUMN bloqueado TINYINT DEFAULT 0"
  ];
  for(const sql of columnas){ try{ await pool.query(sql); }catch(e){} }
  try{ await pool.query("UPDATE negocios SET plan_vence=DATE_ADD(CURDATE(), INTERVAL 30 DAY) WHERE plan_vence IS NULL"); }catch(e){}
  try{ await pool.query("UPDATE negocios SET plan_precio=30 WHERE plan_precio IS NULL"); }catch(e){}
  console.log('✅ Columnas del plan listas');
}
crearColumnasPlan();
async function crearTokenComprobante(){
 try{await pool.query("ALTER TABLE ventas ADD COLUMN token VARCHAR(32)")}catch(e){}
 try{await pool.query("UPDATE ventas SET token=MD5(CONCAT(id,'-',RAND(),'-',NOW())) WHERE token IS NULL")}catch(e){}
}
crearTokenComprobante();
async function crearColumnasFacturacion(){
 for(const sql of ["ALTER TABLE negocios ADD COLUMN ruc VARCHAR(11)","ALTER TABLE negocios ADD COLUMN razon_social VARCHAR(150)","ALTER TABLE negocios ADD COLUMN direccion VARCHAR(200)","ALTER TABLE negocios ADD COLUMN emite_sunat TINYINT DEFAULT 0"]){try{await pool.query(sql)}catch(e){}}
}
crearColumnasFacturacion();
app.put('/api/negocios/:id/facturacion',async(req,res)=>{
 try{const {ruc,razon_social,direccion}=req.body;
 await pool.query("UPDATE negocios SET ruc=?,razon_social=?,direccion=? WHERE id=?",[ruc||null,razon_social||null,direccion||null,req.params.id]);
 res.json({ok:true})}catch(e){res.status(500).json({error:e.message})}
});
async function crearFiadosYape(){
 for(const sql of ["ALTER TABLE negocios ADD COLUMN yape_numero VARCHAR(20)","ALTER TABLE negocios ADD COLUMN yape_nombre VARCHAR(100)","ALTER TABLE negocios ADD COLUMN yape_qr LONGTEXT"]){try{await pool.query(sql)}catch(e){}}
 try{await pool.query("CREATE TABLE IF NOT EXISTS fiados (id INT AUTO_INCREMENT PRIMARY KEY,negocio_id INT,nombre VARCHAR(100),telefono VARCHAR(20),monto DECIMAL(10,2),pagado DECIMAL(10,2) DEFAULT 0,detalle VARCHAR(200),creado TIMESTAMP DEFAULT CURRENT_TIMESTAMP)")}catch(e){}
}
crearFiadosYape();
app.put('/api/negocios/:id/yape',async(req,res)=>{
 try{const {yape_numero,yape_nombre,yape_qr}=req.body;
 await pool.query("UPDATE negocios SET yape_numero=?,yape_nombre=?,yape_qr=? WHERE id=?",[yape_numero||null,yape_nombre||null,yape_qr||null,req.params.id]);
 res.json({ok:true})}catch(e){res.status(500).json({error:e.message})}
});
app.get('/api/fiados',async(req,res)=>{try{const [rows]=await pool.query("SELECT * FROM fiados WHERE negocio_id=? ORDER BY id DESC",[req.query.negocio_id]);res.json(rows)}catch(e){res.status(500).json({error:e.message})}});
app.post('/api/fiados',async(req,res)=>{try{const {negocio_id,nombre,telefono,monto,detalle}=req.body;const [r]=await pool.query("INSERT INTO fiados (negocio_id,nombre,telefono,monto,detalle) VALUES (?,?,?,?,?)",[negocio_id,nombre,telefono||null,monto,detalle||null]);res.json({id:r.insertId})}catch(e){res.status(500).json({error:e.message})}});
app.put('/api/fiados/:id/abonar',async(req,res)=>{try{await pool.query("UPDATE fiados SET pagado=pagado+? WHERE id=? AND negocio_id=?",[req.body.monto,req.params.id,req.body.negocio_id]);res.json({ok:true})}catch(e){res.status(500).json({error:e.message})}});
app.delete('/api/fiados/:id',async(req,res)=>{try{await pool.query("DELETE FROM fiados WHERE id=? AND negocio_id=?",[req.params.id,req.query.negocio_id]);res.json({ok:true})}catch(e){res.status(500).json({error:e.message})}});
app.use(express.static(path.join(__dirname, '../frontend')));
app.get('/', (req,res)=>res.sendFile(path.join(__dirname,'../frontend/index.html')));
// ===== CATEGORIAS Y SUBCATEGORIAS (padre_id) =====
app.get('/api/categorias', async (req,res)=>{
  try{
    const negocio_id = req.query.negocio_id || 1;
    const [propias] = await pool.query("SELECT * FROM categorias WHERE negocio_id=? ORDER BY padre_id IS NOT NULL,padre_id,nombre",[negocio_id]);
    if(propias.length) return res.json(propias);
    const [rows] = await pool.query("SELECT * FROM categorias WHERE negocio_id IS NULL");
    if(rows.length) return res.json(rows);
    await pool.query("INSERT INTO categorias (nombre,negocio_id) VALUES ('General',?)",[negocio_id]);
    const [nuevas] = await pool.query("SELECT * FROM categorias WHERE negocio_id=?",[negocio_id]);
    res.json(nuevas);
  }catch(e){res.status(500).json({error:e.message})}
});
app.post('/api/categorias', async (req,res)=>{
  try{
    const {nombre,negocio_id,padre_id}=req.body;
    if(!nombre||!String(nombre).trim()) return res.status(400).json({error:'Escribe un nombre'});
    const [existe]=await pool.query("SELECT id FROM categorias WHERE nombre=? AND negocio_id=? AND padre_id <=> ?",[String(nombre).trim(),negocio_id,padre_id||null]);
    if(existe.length) return res.status(400).json({error:'Ya existe con ese nombre'});
    if(padre_id){
      const [padre]=await pool.query("SELECT id FROM categorias WHERE id=? AND negocio_id=? AND padre_id IS NULL",[padre_id,negocio_id]);
      if(!padre.length) return res.status(400).json({error:'Categoría padre no válida'});
    }
    const [r]=await pool.query("INSERT INTO categorias (nombre,negocio_id,padre_id) VALUES (?,?,?)",[String(nombre).trim(),negocio_id,padre_id||null]);
    res.json({id:r.insertId});
  }catch(e){res.status(500).json({error:e.message})}
});
app.put('/api/categorias/:id', async (req,res)=>{
  try{
    const {nombre,negocio_id}=req.body;
    if(!nombre||!String(nombre).trim()) return res.status(400).json({error:'Escribe un nombre'});
    const [r]=await pool.query("UPDATE categorias SET nombre=? WHERE id=? AND negocio_id=?",[String(nombre).trim(),req.params.id,negocio_id]);
    if(!r.affectedRows) return res.status(404).json({error:'No es tu categoría'});
    res.json({ok:true});
  }catch(e){res.status(500).json({error:e.message})}
});
app.delete('/api/categorias/:id', async (req,res)=>{
  try{
    const negocio_id=req.query.negocio_id;
    const [cat]=await pool.query("SELECT id FROM categorias WHERE id=? AND negocio_id=?",[req.params.id,negocio_id]);
    if(!cat.length) return res.status(404).json({error:'No es tu categoría'});
    const [hijas]=await pool.query("SELECT id FROM categorias WHERE padre_id=? AND negocio_id=?",[req.params.id,negocio_id]);
    for(const h of hijas) await pool.query("UPDATE productos SET categoria_id=NULL WHERE categoria_id=? AND negocio_id=?",[h.id,negocio_id]);
    await pool.query("DELETE FROM categorias WHERE padre_id=? AND negocio_id=?",[req.params.id,negocio_id]);
    await pool.query("UPDATE productos SET categoria_id=NULL WHERE categoria_id=? AND negocio_id=?",[req.params.id,negocio_id]);
    await pool.query("DELETE FROM categorias WHERE id=? AND negocio_id=?",[req.params.id,negocio_id]);
    res.json({ok:true});
  }catch(e){res.status(500).json({error:e.message})}
});
// ===== MARCAS: crear, editar, eliminar =====
app.get('/api/marcas',async(req,res)=>{try{const [rows]=await pool.query("SELECT * FROM marcas WHERE negocio_id=? AND activo=1 ORDER BY nombre",[req.query.negocio_id||1]);res.json(rows)}catch(e){res.status(500).json({error:e.message})}});
app.post('/api/marcas',async(req,res)=>{
 try{
  const {nombre,negocio_id}=req.body;
  if(!nombre||!String(nombre).trim()) return res.status(400).json({error:'Escribe un nombre'});
  const [existe]=await pool.query("SELECT id FROM marcas WHERE nombre=? AND negocio_id=? AND activo=1",[String(nombre).trim(),negocio_id]);
  if(existe.length) return res.status(400).json({error:'Esa marca ya existe'});
  const [r]=await pool.query("INSERT INTO marcas (nombre,negocio_id) VALUES (?,?)",[String(nombre).trim(),negocio_id]);
  res.json({id:r.insertId});
 }catch(e){res.status(500).json({error:e.message})}
});
app.put('/api/marcas/:id',async(req,res)=>{
 try{
  const {nombre,negocio_id}=req.body;
  if(!nombre||!String(nombre).trim()) return res.status(400).json({error:'Escribe un nombre'});
  const [r]=await pool.query("UPDATE marcas SET nombre=? WHERE id=? AND negocio_id=?",[String(nombre).trim(),req.params.id,negocio_id]);
  if(!r.affectedRows) return res.status(404).json({error:'No es tu marca'});
  res.json({ok:true});
 }catch(e){res.status(500).json({error:e.message})}
});
app.delete('/api/marcas/:id',async(req,res)=>{
 try{
  const [[c]]=await pool.query("SELECT COUNT(*) n FROM productos WHERE marca_id=? AND activo=1 AND negocio_id=?",[req.params.id,req.query.negocio_id]);
  if(c.n) return res.status(400).json({error:'Tiene '+c.n+' productos, cámbialos de marca primero'});
  const [r]=await pool.query("DELETE FROM marcas WHERE id=? AND negocio_id=?",[req.params.id,req.query.negocio_id]);
  if(!r.affectedRows) return res.status(404).json({error:'No es tu marca'});
  res.json({ok:true});
 }catch(e){res.status(500).json({error:e.message})}
});
// ===== PRODUCTOS =====
app.get('/api/productos', async (req,res)=>{
  try{
    const negocio_id=req.query.negocio_id||1;
    const [rows]=await pool.query(`SELECT p.*,c.nombre as categoria,c.padre_id,cp.nombre as categoria_padre,m.nombre as marca FROM productos p LEFT JOIN categorias c ON p.categoria_id=c.id LEFT JOIN categorias cp ON cp.id=c.padre_id LEFT JOIN marcas m ON m.id=p.marca_id WHERE p.activo=1 AND p.negocio_id=? ORDER BY p.nombre`,[negocio_id]);
    res.json(rows);
  }catch(e){res.status(500).json({error:e.message})}
});
app.post('/api/productos', async (req,res)=>{
  let {codigo_barras,nombre,descripcion,categoria_id,marca_id,proveedor_id,precio_compra,precio_venta,stock,stock_minimo,negocio_id,tipo_igv,imagen}=req.body;
  try{
    const [r]=await pool.query(`INSERT INTO productos (codigo_barras,nombre,descripcion,categoria_id,marca_id,proveedor_id,precio_compra,precio_venta,stock,stock_minimo,activo,negocio_id,tipo_igv,imagen) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?,?)`,
    [codigo_barras||null,nombre,descripcion||null,categoria_id||null,marca_id||null,proveedor_id||null,precio_compra,precio_venta,stock,stock_minimo,negocio_id||1,tipo_igv||'gravado',imagen||null]);
    res.json({id:r.insertId});
  }catch(e){res.status(500).json({error:e.message})}
});
app.put('/api/productos/:id', async (req,res)=>{
  try{
    let {nombre,precio_compra,precio_venta,stock,stock_minimo,categoria_id,marca_id,negocio_id,tipo_igv,imagen,codigo_barras}=req.body;
    const [r]=await pool.query("UPDATE productos SET nombre=?,precio_compra=?,precio_venta=?,stock=?,stock_minimo=?,categoria_id=?,marca_id=?,tipo_igv=?,imagen=?,codigo_barras=? WHERE id=? AND negocio_id=?",
    [nombre,precio_compra,precio_venta,stock,stock_minimo,categoria_id||null,marca_id||null,tipo_igv||'gravado',imagen||null,codigo_barras||null,req.params.id,negocio_id]);
    if(!r.affectedRows) return res.status(404).json({error:'No es tu producto'});
    res.json({ok:true});
  }catch(e){res.status(500).json({error:e.message})}
});
app.delete('/api/productos/:id', async (req,res)=>{
  try{
    const [r]=await pool.query("UPDATE productos SET activo=0 WHERE id=? AND negocio_id=?",[req.params.id,req.query.negocio_id]);
    if(!r.affectedRows) return res.status(404).json({error:'No es tu producto'});
    res.json({ok:true});
  }catch(e){res.status(500).json({error:e.message})}
});
app.post('/api/ventas', async (req,res)=>{
  const {cliente_id,usuario_id,items,descuento=0,metodo_pago,monto_recibido,negocio_id,tipo_comprobante='ticket',cliente_doc='',cliente_nombre=''}=req.body;
  if(!items||!items.length) return res.status(400).json({error:'Carrito vacío'});
  if(tipo_comprobante==='boleta'&&cliente_doc.length!==8) return res.status(400).json({error:'Boleta necesita DNI 8'});
  if(tipo_comprobante==='factura'&&(cliente_doc.length!==11||!cliente_nombre)) return res.status(400).json({error:'Factura necesita RUC 11 y Razón Social'});
  if(['boleta','factura'].includes(String(tipo_comprobante).toLowerCase())){
    try{const [[neg]]=await pool.query("SELECT emite_sunat FROM negocios WHERE id=?",[negocio_id]);
    if(!neg||Number(neg.emite_sunat||0)!==1) return res.status(403).json({error:'Este negocio no emite boleta/factura, solo ticket'});}catch(e){}
  }
  const conn=await pool.getConnection();
  try{
    await conn.beginTransaction();
    let subtotalTotal=0,igvTotal=0,totalConIGV=0;
    for(const it of items){
      const [prod]=await conn.query("SELECT * FROM productos WHERE id=? AND negocio_id=? FOR UPDATE",[it.producto_id,negocio_id]);
      if(!prod[0]||prod[0].stock<it.cantidad) throw new Error('Stock insuficiente');
      let precio=Number(it.precio_unitario),tipo=prod[0].tipo_igv||'gravado';
      let sub=tipo==='gravado'?precio/1.18:precio, igv=tipo==='gravado'?precio-sub:0;
      subtotalTotal+=sub*it.cantidad; igvTotal+=igv*it.cantidad; totalConIGV+=precio*it.cantidad;
    }
    const total=totalConIGV-Number(descuento||0), vuelto=monto_recibido?Number(monto_recibido)-total:0;
    const [venta]=await conn.query(`INSERT INTO ventas (cliente_id,usuario_id,subtotal,igv,descuento,total,metodo_pago,monto_recibido,vuelto,negocio_id,tipo_comprobante,cliente_doc,cliente_nombre) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [cliente_id||null,usuario_id||1,subtotalTotal,igvTotal,descuento,total,metodo_pago||'Efectivo',monto_recibido||total,vuelto,negocio_id,tipo_comprobante,cliente_doc||null,cliente_nombre||null]);
    for(const it of items){
      await conn.query("INSERT INTO detalle_ventas (venta_id,producto_id,cantidad,precio_unitario,subtotal) VALUES (?,?,?,?,?)",[venta.insertId,it.producto_id,it.cantidad,it.precio_unitario,it.cantidad*it.precio_unitario]);
      await conn.query("UPDATE productos SET stock=stock-? WHERE id=?",[it.cantidad,it.producto_id]);
    }
   console.log('VENTA>>>', tipo_comprobante, cliente_doc);
    let sunat=null;
if(['boleta','factura'].includes(String(tipo_comprobante).toLowerCase())){
 try{
  await conn.query("CREATE TABLE IF NOT EXISTS sunat_correlativos(tipo VARCHAR(30) PRIMARY KEY,ultimo INT NOT NULL)");
  await conn.query("INSERT IGNORE INTO sunat_correlativos VALUES('boleta',2),('factura',0)");
  await conn.query("UPDATE sunat_correlativos SET ultimo=ultimo+1 WHERE tipo=?",[tipo_comprobante]);
  const [[c]]=await conn.query("SELECT ultimo FROM sunat_correlativos WHERE tipo=?",[tipo_comprobante]);
  const itemsSunat=[];
  for(const it of items){const [[p]]=await conn.query("SELECT nombre,tipo_igv FROM productos WHERE id=?",[it.producto_id]);
   const imp=it.cantidad*it.precio_unitario,g=p.tipo_igv==='gravado';
   itemsSunat.push({nombre:p.nombre,cantidad:it.cantidad,precio_unitario:it.precio_unitario,base:g?imp/1.18:imp,igv:g?imp-imp/1.18:0,tipo_igv:p.tipo_igv});}
  sunat=await emitirSunat({tipo:tipo_comprobante,correlativo:c.ultimo,cliente_doc,cliente_nombre,subtotal:subtotalTotal,igv:igvTotal,total,items:itemsSunat});
 }catch(e){sunat={error:e.message}}
}
if(sunat){
  for(const col of ["sunat_serie VARCHAR(10)","sunat_correlativo INT","sunat_codigo VARCHAR(10)","sunat_descripcion TEXT","sunat_estado VARCHAR(20)"]){
    try{await conn.query(`ALTER TABLE ventas ADD COLUMN ${col}`)}catch(e){}
  }
  await conn.query("UPDATE ventas SET sunat_serie=?,sunat_correlativo=?,sunat_codigo=?,sunat_descripcion=?,sunat_estado=? WHERE id=?",
  [sunat.serie||null,sunat.correlativo||null,sunat.codigo||null,sunat.descripcion||sunat.error||null,sunat.codigo==='0'?'ACEPTADO':(sunat.error?'ERROR':'OBSERVADO'),venta.insertId]);
}
await conn.commit();
    const token=crypto.randomBytes(8).toString('hex');
    try{await pool.query("UPDATE ventas SET token=? WHERE id=?",[token,venta.insertId])}catch(e){}
    console.log('SUNAT>>>',JSON.stringify(sunat));res.json({venta_id:venta.insertId,total,subtotal:subtotalTotal,igv:igvTotal,vuelto,sunat,token});
  }catch(e){await conn.rollback();res.status(400).json({error:e.message})}
  finally{conn.release()}
});
app.get('/api/ventas', async (req,res)=>{
  try{const [rows]=await pool.query('SELECT * FROM ventas WHERE negocio_id=? ORDER BY fecha DESC LIMIT 100',[req.query.negocio_id||1]);res.json(rows)}
  catch(e){res.status(500).json({error:e.message})}
});
app.get('/api/ventas/:id', async (req,res)=>{
  try{
    const [v]=await pool.query('SELECT v.*,n.nombre_negocio,n.ruc,n.razon_social,n.direccion FROM ventas v LEFT JOIN negocios n ON n.id=v.negocio_id WHERE v.id=?',[req.params.id]);
    if(!v.length) return res.status(404).json({error:'No encontrada'});
    const esDuenoVenta=req.query.negocio_id&&Number(req.query.negocio_id)===Number(v[0].negocio_id);
    if(!esDuenoVenta&&(!v[0].token||req.query.t!==v[0].token)) return res.status(403).json({error:'Link no válido'});
    const [items]=await pool.query('SELECT dv.*,p.nombre FROM detalle_ventas dv JOIN productos p ON p.id=dv.producto_id WHERE dv.venta_id=?',[req.params.id]);
    res.json({venta:v[0],items});
  }catch(e){res.status(500).json({error:e.message})}
});
app.get('/api/clientes', async (req,res)=>{
  try{const [rows]=await pool.query("SELECT * FROM clientes WHERE negocio_id=? ORDER BY nombre",[req.query.negocio_id||1]);res.json(rows)}
  catch(e){res.status(500).json({error:e.message})}
});
app.post('/api/clientes', async (req,res)=>{
  try{const {nombre,doc,tipo_doc,telefono,negocio_id}=req.body;
  const [r]=await pool.query("INSERT INTO clientes (nombre,doc,tipo_doc,telefono,negocio_id) VALUES (?,?,?,?,?)",[nombre,doc,tipo_doc||'DNI',telefono||null,negocio_id]);
  res.json({id:r.insertId})}catch(e){res.status(500).json({error:e.message})}
});
app.delete('/api/clientes/:id', async (req,res)=>{
  try{await pool.query("DELETE FROM clientes WHERE id=? AND negocio_id=?",[req.params.id,req.query.negocio_id]);res.json({ok:true})}
  catch(e){res.status(500).json({error:e.message})}
});
const intentosLogin={};
app.post('/api/login', async (req,res)=>{
  const {email,password}=req.body;
  const llave=(email||'')+'|'+req.ip, ahora=Date.now();
  if(intentosLogin[llave]&&intentosLogin[llave].hasta>ahora) return res.status(429).json({error:'Muchos intentos, espera 5 minutos'});
  try{
    const [rows]=await pool.query("SELECT *,DATE_FORMAT(plan_vence,'%Y-%m-%d') as plan_vence_txt FROM negocios WHERE email=? AND activo=1",[email]);
    if(!rows.length||!verificarClave(password,rows[0].password)){let i=intentosLogin[llave]||{n:0,hasta:0};i.n++;if(i.n>=5){i.hasta=ahora+5*60*1000;i.n=0}intentosLogin[llave]=i;return res.status(401).json({error:'Correo o contraseña incorrectos'});}
    delete intentosLogin[llave];
    if(!String(rows[0].password).startsWith('scrypt$'))pool.query("UPDATE negocios SET password=? WHERE id=?",[hashClave(password),rows[0].id]).catch(()=>{});
    const n=rows[0];
    res.json({ok:true,negocio:{token:crearToken(n),id:n.id,nombre_negocio:n.nombre_negocio,dueno:n.dueno,email:n.email,telefono:n.telefono,tipo_negocio:n.tipo_negocio||'general',plan_precio:Number(n.plan_precio||30),plan_vence:n.plan_vence_txt,bloqueado:Number(n.bloqueado||0),ruc:n.ruc||'',razon_social:n.razon_social||'',direccion:n.direccion||'',emite_sunat:Number(n.emite_sunat||0),yape_numero:n.yape_numero||'',yape_nombre:n.yape_nombre||'',yape_qr:n.yape_qr||''}});
  }catch(e){res.status(500).json({error:e.message})}
});
app.post('/api/negocios', async (req,res)=>{
  const {nombre_negocio,dueno,email,password,telefono,tipo_negocio}=req.body;
  try{
    if(!email||!password||String(password).length<6) return res.status(400).json({error:'Correo y clave de mínimo 6'});
    const [existe]=await pool.query("SELECT id FROM negocios WHERE email=?",[email]);
    if(existe.length) return res.status(400).json({error:'Ese correo ya tiene un negocio, inicia sesión'});
    const [r]=await pool.query("INSERT INTO negocios (nombre_negocio,dueno,email,password,telefono,tipo_negocio,plan_precio,plan_vence,bloqueado) VALUES (?,?,?,?,?,?,30,DATE_ADD(CURDATE(),INTERVAL 30 DAY),0)",
    [nombre_negocio,dueno,email,hashClave(password),telefono||null,tipo_negocio||'general']);
    const plantillas={bodega:['Bebidas','Snacks','Lácteos','Abarrotes','Limpieza'],ropa:['Polos','Pantalones','Casacas','Zapatillas','Accesorios'],celulares:['Celulares','Accesorios','Fundas','Cargadores','Repuestos'],comida:['Platos','Bebidas','Postres','Combos','Extras'],ferreteria:['Herramientas','Pinturas','Tornillos','Eléctricos','Plomería'],farmacia:['Medicinas','Vitaminas','Cuidado Personal','Bebés','Primeros Auxilios'],general:['General','Ofertas','Nuevos'],perfumes:['Perfumes','Colonias','Sets','Cuidado Personal']};
    for(let c of (plantillas[tipo_negocio]||plantillas.general))
      await pool.query("INSERT INTO categorias (nombre,negocio_id) VALUES (?,?)",[c,r.insertId]);
    res.json({id:r.insertId,mensaje:'Negocio creado ✅ Plan S/30 vence en 30 días'});
  }catch(e){res.status(500).json({error:e.message})}
});
app.get('/api/negocios', async (req,res)=>{
  if(req.usuario.email.toLowerCase()!==DUENO_EMAIL) return res.status(403).json({error:'Solo el dueño'});
  try{
    const [rows]=await pool.query("SELECT id,nombre_negocio,dueno,email,telefono,activo,fecha_registro,tipo_negocio,plan_precio,DATE_FORMAT(plan_vence,'%Y-%m-%d') as plan_vence,bloqueado,ruc,razon_social,emite_sunat FROM negocios ORDER BY id DESC");
    res.json(rows);
  }catch(e){res.status(500).json({error:e.message})}
});
app.put('/api/negocios/:id/plan', async (req,res)=>{
  try{
    const {plan_precio,plan_vence,bloqueado,renovar,emite_sunat}=req.body;
    if(req.usuario.email.toLowerCase()!==DUENO_EMAIL) return res.status(403).json({error:'Solo el dueño'});
    if(emite_sunat!==undefined){
      await pool.query("UPDATE negocios SET emite_sunat=? WHERE id=?",[emite_sunat?1:0,req.params.id]);
    }else if(renovar){
      await pool.query("UPDATE negocios SET plan_vence=DATE_ADD(GREATEST(COALESCE(plan_vence,CURDATE()),CURDATE()),INTERVAL 30 DAY),bloqueado=0 WHERE id=?",[req.params.id]);
    }else{
      await pool.query("UPDATE negocios SET plan_precio=COALESCE(?,plan_precio),plan_vence=COALESCE(?,plan_vence),bloqueado=COALESCE(?,bloqueado) WHERE id=?",
      [plan_precio||null,plan_vence||null,bloqueado===undefined?null:(bloqueado?1:0),req.params.id]);
    }
    const [rows]=await pool.query("SELECT id,nombre_negocio,email,plan_precio,DATE_FORMAT(plan_vence,'%Y-%m-%d') as plan_vence,bloqueado,emite_sunat FROM negocios WHERE id=?",[req.params.id]);
    res.json({ok:true,negocio:rows[0]});
  }catch(e){res.status(500).json({error:e.message})}
});
app.get('/api/dashboard/stats', async (req,res)=>{
  try{
    const negocio_id=req.query.negocio_id||1;
    const [ventasHoy]=await pool.query("SELECT COUNT(*) as total,COALESCE(SUM(total),0) as monto FROM ventas WHERE DATE(fecha)=CURDATE() AND negocio_id=?",[negocio_id]);
    const [ventasMes]=await pool.query("SELECT COUNT(*) as total,COALESCE(SUM(total),0) as monto FROM ventas WHERE MONTH(fecha)=MONTH(CURDATE()) AND YEAR(fecha)=YEAR(CURDATE()) AND negocio_id=?",[negocio_id]);
    const [bajoStock]=await pool.query("SELECT * FROM productos WHERE stock<=stock_minimo AND activo=1 AND negocio_id=?",[negocio_id]);
    const [top]=await pool.query("SELECT p.nombre,SUM(dv.cantidad) as vendidos FROM detalle_ventas dv JOIN productos p ON p.id=dv.producto_id WHERE p.negocio_id=? GROUP BY p.id ORDER BY vendidos DESC LIMIT 5",[negocio_id]);
    const [ultimas]=await pool.query("SELECT * FROM ventas WHERE negocio_id=? ORDER BY id DESC LIMIT 10",[negocio_id]);
    res.json({ventasHoy:ventasHoy[0],ventasMes:ventasMes[0],bajoStock,top,ultimas});
  }catch(e){res.status(500).json({error:e.message})}
});
async function crearTablaGastos(){try{await pool.query(`CREATE TABLE IF NOT EXISTS gastos (id INT AUTO_INCREMENT PRIMARY KEY,negocio_id INT,concepto VARCHAR(150),categoria VARCHAR(50),monto DECIMAL(10,2),fecha DATE,creado TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);console.log('✅ Tabla gastos lista')}catch(e){console.log(e.message)}}
crearTablaGastos();
app.get('/api/gastos',async(req,res)=>{try{const [rows]=await pool.query("SELECT *,DATE_FORMAT(fecha,'%Y-%m-%d') as fecha_txt FROM gastos WHERE negocio_id=? ORDER BY fecha DESC,id DESC LIMIT 100",[req.query.negocio_id||1]);res.json(rows)}catch(e){res.status(500).json({error:e.message})}});
app.post('/api/gastos',async(req,res)=>{try{const {negocio_id,concepto,categoria,monto,fecha}=req.body;if(!concepto||!monto)return res.status(400).json({error:'Falta concepto y monto'});const [r]=await pool.query("INSERT INTO gastos (negocio_id,concepto,categoria,monto,fecha) VALUES (?,?,?,?,COALESCE(?,CURDATE()))",[negocio_id,concepto,categoria||'Otro',monto,fecha||null]);res.json({id:r.insertId})}catch(e){res.status(500).json({error:e.message})}});
app.delete('/api/gastos/:id',async(req,res)=>{try{await pool.query("DELETE FROM gastos WHERE id=? AND negocio_id=?",[req.params.id,req.query.negocio_id]);res.json({ok:true})}catch(e){res.status(500).json({error:e.message})}});
app.get('/api/ganancias',async(req,res)=>{try{const negocio_id=req.query.negocio_id||1;const [rows]=await pool.query(`SELECT p.id,p.nombre,p.precio_compra,p.precio_venta,COALESCE(SUM(CASE WHEN v.id IS NOT NULL THEN dv.cantidad ELSE 0 END),0) as vendidos,COALESCE(SUM(CASE WHEN v.id IS NOT NULL THEN dv.cantidad*dv.precio_unitario ELSE 0 END),0) as ingreso,COALESCE(SUM(CASE WHEN v.id IS NOT NULL THEN dv.cantidad*p.precio_compra ELSE 0 END),0) as costo,COALESCE(SUM(CASE WHEN v.id IS NOT NULL THEN dv.cantidad*(dv.precio_unitario-p.precio_compra) ELSE 0 END),0) as ganancia FROM productos p LEFT JOIN detalle_ventas dv ON dv.producto_id=p.id LEFT JOIN ventas v ON v.id=dv.venta_id AND MONTH(v.fecha)=MONTH(CURDATE()) AND YEAR(v.fecha)=YEAR(CURDATE()) WHERE p.negocio_id=? AND p.activo=1 GROUP BY p.id ORDER BY ganancia DESC`,[negocio_id]);res.json(rows)}catch(e){res.status(500).json({error:e.message})}});
app.get('/api/cierre',async(req,res)=>{try{const negocio_id=req.query.negocio_id||1,fecha=req.query.fecha||null;const [porMetodo]=await pool.query("SELECT metodo_pago,COUNT(*) as cantidad,COALESCE(SUM(total),0) as monto FROM ventas WHERE negocio_id=? AND DATE(fecha)=COALESCE(?,CURDATE()) GROUP BY metodo_pago",[negocio_id,fecha]);const [total]=await pool.query("SELECT COUNT(*) as cantidad,COALESCE(SUM(total),0) as monto FROM ventas WHERE negocio_id=? AND DATE(fecha)=COALESCE(?,CURDATE())",[negocio_id,fecha]);const [gastos]=await pool.query("SELECT COALESCE(SUM(monto),0) as monto FROM gastos WHERE negocio_id=? AND fecha=COALESCE(?,CURDATE())",[negocio_id,fecha]);res.json({porMetodo,total:total[0],gastosHoy:Number(gastos[0].monto)})}catch(e){res.status(500).json({error:e.message})}});
app.delete('/api/ventas/:id',async(req,res)=>{
 const conn=await pool.getConnection();
 try{
  await conn.beginTransaction();
  const [v]=await conn.query("SELECT * FROM ventas WHERE id=? AND negocio_id=?",[req.params.id,req.query.negocio_id]);
  if(!v.length)throw new Error('No es tu venta');
  const venta=v[0];
  const [items]=await conn.query("SELECT dv.*,p.nombre,p.tipo_igv FROM detalle_ventas dv JOIN productos p ON p.id=dv.producto_id WHERE dv.venta_id=?",[req.params.id]);
  let nota=null;
  if(venta.sunat_serie&&venta.sunat_estado==='ACEPTADO'){
   await conn.query("CREATE TABLE IF NOT EXISTS sunat_correlativos(tipo VARCHAR(30) PRIMARY KEY,ultimo INT NOT NULL)");
   const tipoNC='nota_'+venta.tipo_comprobante;
   await conn.query("INSERT IGNORE INTO sunat_correlativos VALUES(?,0)",[tipoNC]);
   await conn.query("UPDATE sunat_correlativos SET ultimo=ultimo+1 WHERE tipo=?",[tipoNC]);
   const [[c]]=await conn.query("SELECT ultimo FROM sunat_correlativos WHERE tipo=?",[tipoNC]);
   const itemsSunat=items.map(it=>{
    const imp=it.cantidad*it.precio_unitario,g=it.tipo_igv==='gravado';
    return {nombre:it.nombre,cantidad:it.cantidad,precio_unitario:it.precio_unitario,base:g?imp/1.18:imp,igv:g?imp-imp/1.18:0,tipo_igv:it.tipo_igv};
   });
   nota=await emitirNotaCredito({tipo_original:venta.tipo_comprobante,serie_original:venta.sunat_serie,correlativo_original:venta.sunat_correlativo,correlativo:c.ultimo,cliente_doc:venta.cliente_doc,cliente_nombre:venta.cliente_nombre,subtotal:Number(venta.subtotal),igv:Number(venta.igv),total:Number(venta.total),items:itemsSunat});
   console.log('NOTA CREDITO>>>',JSON.stringify(nota));
   if(nota.codigo!=='0')throw new Error('SUNAT no aceptó la nota de crédito: '+(nota.descripcion||nota.codigo));
  }
  for(const it of items)await conn.query("UPDATE productos SET stock=stock+? WHERE id=?",[it.cantidad,it.producto_id]);
  await conn.query("DELETE FROM detalle_ventas WHERE venta_id=?",[req.params.id]);
  await conn.query("DELETE FROM ventas WHERE id=?",[req.params.id]);
  await conn.commit();
  res.json({ok:true,nota});
 }catch(e){await conn.rollback();res.status(400).json({error:e.message})}
 finally{conn.release()}
});
app.post('/api/productos/importar',async(req,res)=>{
  const {negocio_id,productos}=req.body;
  if(!Array.isArray(productos)||!productos.length)return res.status(400).json({error:'Sin productos'});
  let creados=0,actualizados=0,errores=0;
  for(const p of productos){
    try{
      if(!p.nombre)throw new Error('sin nombre');
      let categoria_id=null,marca_id=null;
      if(p.categoria){
        const [c]=await pool.query("SELECT id FROM categorias WHERE nombre=? AND negocio_id=? AND padre_id IS NULL",[p.categoria,negocio_id]);
        if(c.length)categoria_id=c[0].id;
        else{const [n]=await pool.query("INSERT INTO categorias (nombre,negocio_id) VALUES (?,?)",[p.categoria,negocio_id]);categoria_id=n.insertId;}
        if(p.subcategoria){
          const [s]=await pool.query("SELECT id FROM categorias WHERE nombre=? AND negocio_id=? AND padre_id=?",[p.subcategoria,negocio_id,categoria_id]);
          if(s.length)categoria_id=s[0].id;
          else{const [n]=await pool.query("INSERT INTO categorias (nombre,negocio_id,padre_id) VALUES (?,?,?)",[p.subcategoria,negocio_id,categoria_id]);categoria_id=n.insertId;}
        }
      }
      if(p.marca){
        const [m]=await pool.query("SELECT id FROM marcas WHERE nombre=? AND negocio_id=? AND activo=1",[p.marca,negocio_id]);
        if(m.length)marca_id=m[0].id;
        else{const [n]=await pool.query("INSERT INTO marcas (nombre,negocio_id) VALUES (?,?)",[p.marca,negocio_id]);marca_id=n.insertId;}
      }
      let [existe]=p.codigo_barras
        ?await pool.query("SELECT id FROM productos WHERE codigo_barras=? AND negocio_id=?",[p.codigo_barras,negocio_id])
        :await pool.query("SELECT id FROM productos WHERE nombre=? AND negocio_id=?",[p.nombre,negocio_id]);
      if(!existe.length)[existe]=await pool.query("SELECT id FROM productos WHERE nombre=? AND negocio_id=?",[p.nombre,negocio_id]);
      const datos=[p.codigo_barras||null,p.nombre,categoria_id,marca_id,Number(p.precio_compra||0),Number(p.precio_venta||0),Number(p.stock||0)];
      if(existe.length){
        await pool.query("UPDATE productos SET codigo_barras=?,nombre=?,categoria_id=COALESCE(?,categoria_id),marca_id=COALESCE(?,marca_id),precio_compra=?,precio_venta=?,stock=?,activo=1 WHERE id=? AND negocio_id=?",[...datos,existe[0].id,negocio_id]);
        actualizados++;
      }else{
        await pool.query("INSERT INTO productos (codigo_barras,nombre,categoria_id,marca_id,precio_compra,precio_venta,stock,stock_minimo,activo,negocio_id,tipo_igv) VALUES (?,?,?,?,?,?,?,?,5,1,?,'gravado')",[...datos,negocio_id]);
        creados++;
      }
    }catch(e){errores++}
  }
  res.json({ok:true,creados,actualizados,errores});
});
app.get('/api/respaldo',async(req,res)=>{try{const id=req.query.negocio_id;if(!id)return res.status(400).json({error:'Falta negocio'});const q=async(sql)=>{try{const [r]=await pool.query(sql,[id]);return r}catch(e){return[]}};res.json({fecha:new Date().toISOString(),negocio_id:id,productos:await q("SELECT * FROM productos WHERE negocio_id=?"),categorias:await q("SELECT * FROM categorias WHERE negocio_id=?"),marcas:await q("SELECT * FROM marcas WHERE negocio_id=?"),ventas:await q("SELECT * FROM ventas WHERE negocio_id=?"),clientes:await q("SELECT * FROM clientes WHERE negocio_id=?"),fiados:await q("SELECT * FROM fiados WHERE negocio_id=?"),gastos:await q("SELECT * FROM gastos WHERE negocio_id=?")})}catch(e){res.status(500).json({error:e.message})}});
app.put('/api/negocios/:id/clave',async(req,res)=>{
 try{
  const {actual,nueva}=req.body;
  if(!nueva||String(nueva).length<6)return res.status(400).json({error:'La nueva clave mínimo 6'});
  const [[n]]=await pool.query("SELECT password FROM negocios WHERE id=?",[req.params.id]);
  if(!n||!verificarClave(actual,n.password))return res.status(401).json({error:'Tu clave actual no es correcta'});
  await pool.query("UPDATE negocios SET password=? WHERE id=?",[hashClave(nueva),req.params.id]);
  res.json({ok:true});
 }catch(e){res.status(500).json({error:e.message})}
});
app.post('/api/gemini/fondo-blanco',async(req,res)=>{try{const {imagen,mime}=req.body;if(!imagen)return res.status(400).json({error:'Falta la foto'});const prompt='Recorta solo el producto y ponlo centrado sobre fondo blanco puro de catalogo, luz suave. No cambies el producto ni su etiqueta, textos, colores ni forma. Quita mesa, manos y todo el fondo.';let ultimoError='';for(const modelo of ['gemini-2.5-flash-image','gemini-3.1-flash-image']){try{const r=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+modelo+':generateContent?key='+process.env.GEMINI_API_KEY,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({contents:[{parts:[{text:prompt},{inline_data:{mime_type:mime||'image/jpeg',data:imagen}}]}]})});const d=await r.json();if(!r.ok)throw new Error((d.error&&d.error.message)||'Error Gemini');const img=d.candidates[0].content.parts.find(p=>p.inlineData||p.inline_data);if(!img)throw new Error('Gemini no devolvio imagen');return res.json({imagen:(img.inlineData||img.inline_data).data});}catch(e){ultimoError=e.message}}res.status(500).json({error:ultimoError});}catch(e){res.status(500).json({error:e.message})}});
app.post('/api/gemini/foto-producto',async(req,res)=>{
try{
if(!process.env.GEMINI_API_KEY) return res.status(500).json({error:'Falta GEMINI_API_KEY'});
const {imagen,mime}=req.body;
if(!imagen) return res.status(400).json({error:'Falta la foto'});
const prompt='Mira la foto de este producto de una tienda de la selva peruana. Responde SOLO un JSON valido, sin markdown, con estas claves: {"nombre":"nombre corto del producto con marca y presentacion si se ve","descripcion":"explicacion atractiva para un cliente, que es, calidad o grado si aplica, para que sirve y cuando usarlo, maximo 4 lineas, sin precio ni stock","marca":"marca si se ve, si no vacio","categoria":"categoria general del producto, una o dos palabras"}. Si no estas seguro de un dato, no lo inventes.';
let ultimoError='';
for(const modelo of ['gemini-flash-lite-latest','gemini-flash-latest']){
try{
const r=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+modelo+':generateContent?key='+process.env.GEMINI_API_KEY,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({contents:[{parts:[{text:prompt},{inline_data:{mime_type:mime||'image/jpeg',data:imagen}}]}]})});
const d=await r.json();
if(!r.ok) throw new Error((d.error&&d.error.message)||'Error Gemini');
let texto=d.candidates[0].content.parts.map(p=>p.text||'').join('').replace(/```json|```/g,'').trim();
return res.json(JSON.parse(texto));
}catch(e){ultimoError=e.message}
}
res.status(500).json({error:ultimoError});
}catch(e){res.status(500).json({error:e.message})}
});// ===== GEMINI: asistente de voz de la tienda =====
app.post('/api/gemini/preguntar',async(req,res)=>{
 try{
  if(!process.env.GEMINI_API_KEY) return res.status(500).json({error:'Falta GEMINI_API_KEY en el servidor'});
  const {pregunta,historial}=req.body;
  const negocio_id=req.body.negocio_id||req.usuario.id;
  if(!pregunta) return res.status(400).json({error:'Pregunta vacía'});
  const [productos]=await pool.query(
   `SELECT p.nombre,p.precio_venta,p.stock,c.nombre AS categoria,cp.nombre AS categoria_padre,m.nombre AS marca
    FROM productos p
    LEFT JOIN categorias c ON c.id=p.categoria_id
    LEFT JOIN categorias cp ON cp.id=c.padre_id
    LEFT JOIN marcas m ON m.id=p.marca_id
    WHERE p.activo=1 AND p.negocio_id=? ORDER BY p.nombre LIMIT 500`,[negocio_id]);
  const [[neg]]=await pool.query("SELECT nombre_negocio FROM negocios WHERE id=?",[negocio_id]);
  const inventario=productos.map(p=>
   `- ${p.nombre} | Categoría: ${p.categoria_padre?p.categoria_padre+' / ':''}${p.categoria||'Sin categoría'} | Marca: ${p.marca||'Sin marca'} | Precio: S/ ${Number(p.precio_venta).toFixed(2)} | Stock: ${p.stock}`
  ).join('\n')||'Sin productos registrados';
  const sistema=`Eres el asistente de voz de la tienda "${neg?neg.nombre_negocio:'BachStore'}", en Perú. Respondes hablando, en español, corto y claro, máximo 3 frases.
REGLAS: Solo usa el inventario de abajo, nunca inventes productos, precios ni stock. Si no hay algo, dilo y sugiere lo más parecido que sí haya. Di el precio en soles y cuántos quedan. Si stock es 0, di que está agotado. Nada de listas, asteriscos ni emojis, porque tu respuesta se lee en voz alta.
INVENTARIO REAL:
${inventario}`;
  const contents=[];
  for(const h of (Array.isArray(historial)?historial.slice(-6):[]))
    contents.push({role:h.rol==='modelo'?'model':'user',parts:[{text:String(h.texto||'').slice(0,500)}]});
  contents.push({role:'user',parts:[{text:String(pregunta).slice(0,500)}]});
  let respuesta=null,ultimoError='';
  for(const modelo of ['gemini-flash-lite-latest','gemini-flash-latest']){
   const r=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`,{
    method:'POST',
    headers:{'Content-Type':'application/json','x-goog-api-key':process.env.GEMINI_API_KEY},
    body:JSON.stringify({systemInstruction:{parts:[{text:sistema}]},contents,generationConfig:{maxOutputTokens:600,temperature:0.3}})
   });
   const d=await r.json().catch(()=>({}));
   if(r.ok){respuesta=(d.candidates?.[0]?.content?.parts||[]).map(p=>p.text||'').join('').trim();if(respuesta)break}
   ultimoError=d.error?.message||('Error '+r.status);
  }
  if(!respuesta) return res.status(502).json({error:'Gemini no respondió: '+ultimoError});
  res.json({ok:true,respuesta});
 }catch(e){res.status(500).json({error:e.message})}
});
// Convertir una categoría en marca, moviendo sus productos
app.post('/api/categorias/:id/convertir-marca',async(req,res)=>{
 try{
  const negocio_id=req.body.negocio_id;
  const [[cat]]=await pool.query("SELECT * FROM categorias WHERE id=? AND negocio_id=? AND padre_id IS NULL",[req.params.id,negocio_id]);
  if(!cat) return res.status(404).json({error:'No es tu categoría'});
  let [[marca]]=await pool.query("SELECT id FROM marcas WHERE nombre=? AND negocio_id=? AND activo=1",[cat.nombre,negocio_id]);
  if(!marca){const [r]=await pool.query("INSERT INTO marcas (nombre,negocio_id) VALUES (?,?)",[cat.nombre,negocio_id]);marca={id:r.insertId}}
  const [hijas]=await pool.query("SELECT id FROM categorias WHERE padre_id=? AND negocio_id=?",[cat.id,negocio_id]);
  let movidos=0;
   for(const h of hijas){const [u]=await pool.query("UPDATE productos SET marca_id=?,categoria_id=NULL WHERE categoria_id=? AND negocio_id=?",[marca.id,h.id,negocio_id]);movidos+=u.affectedRows}
  const [u]=await pool.query("UPDATE productos SET marca_id=?,categoria_id=NULL WHERE categoria_id=? AND negocio_id=?",[marca.id,cat.id,negocio_id]);
  movidos+=u.affectedRows;
  await pool.query("DELETE FROM categorias WHERE padre_id=? AND negocio_id=?",[cat.id,negocio_id]);
  await pool.query("DELETE FROM categorias WHERE id=? AND negocio_id=?",[cat.id,negocio_id]);
  res.json({ok:true,movidos});
 }catch(e){res.status(500).json({error:e.message})}
});
// ===== DNI / RUC automatico =====
app.get('/api/doc/:numero', async (req, res) => {
  const n = req.params.numero;
  const url = n.length === 8
    ? 'https://api.apis.net.pe/v2/reniec/dni?numero=' + n
    : 'https://api.apis.net.pe/v2/sunat/ruc?numero=' + n;
  try {
    const r = await fetch(url, { headers: { 'Authorization': 'Bearer ' + process.env.APIS_TOKEN } });
    res.json(await r.json());
  } catch (e) { res.json({}); }
});
const PORT=process.env.PORT||3001;
app.get('/imgly/*splat',async(req,res)=>{try{const r=await fetch('https://staticimgly.com/@imgly/background-removal-data/1.7.0/dist/'+req.params.splat.join('/'));res.status(r.status);res.set('Content-Type',r.headers.get('content-type')||'application/octet-stream');res.send(Buffer.from(await r.arrayBuffer()))}catch(e){res.status(502).send(e.message)}});
app.listen(PORT,()=>console.log(`✅ BachStore API en http://localhost:${PORT}`));