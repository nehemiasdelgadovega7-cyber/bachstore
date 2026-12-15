const express = require('express');
const mysql = require('mysql2/promise');
const cors = require('cors');
const path = require('path');
require('dotenv').config({ path: __dirname + '/.env' });

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  port: process.env.DB_PORT || 3306,
  waitForConnections: true,
  connectionLimit: 10,
  allowPublicKeyRetrieval: true
});

// ===== MOSTRAR TIENDA BONITA =====
app.use(express.static(path.join(__dirname, '../frontend')));
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/index.html'));
});

// ===== CATEGORIAS POR NEGOCIO - CLAVE PARA TODO TIPO DE NEGOCIO =====
app.get('/api/categorias', async (req,res)=>{
  try{
    const negocio_id = req.query.negocio_id || 1;
    const [propias] = await pool.query("SELECT * FROM categorias WHERE negocio_id=?", [negocio_id]);
    if(propias.length > 0) return res.json(propias);
    const [rows]=await pool.query("SELECT * FROM categorias WHERE negocio_id IS NULL");
    if(rows.length > 0) return res.json(rows);
    // ARREGLO: Si no hay ninguna categoria, creamos General automaticamente
    await pool.query("INSERT INTO categorias (nombre, negocio_id) VALUES ('General',?)", [negocio_id]);
    const [nuevas] = await pool.query("SELECT * FROM categorias WHERE negocio_id=?", [negocio_id]);
    res.json(nuevas);
  }catch(e){res.status(500).json({error:e.message})}
});

app.post('/api/categorias', async (req,res)=>{
  try{
    const { nombre, negocio_id } = req.body;
    if(!nombre || !negocio_id) return res.status(400).json({error:'Falta nombre y negocio_id'});
    const [r] = await pool.query("INSERT INTO categorias (nombre, negocio_id) VALUES (?,?)", [nombre, negocio_id]);
    res.json({id: r.insertId, mensaje:'Categoría creada ✅'});
  }catch(e){res.status(500).json({error:e.message})}
});

app.get('/api/dashboard', async (req, res) => {
  try {
    const negocio_id = req.query.negocio_id || 1;
    const [ventasHoy] = await pool.query(`SELECT IFNULL(SUM(total),0) as total FROM ventas WHERE DATE(fecha)=CURDATE() AND negocio_id=?`, [negocio_id]);
    const [productos] = await pool.query(`SELECT COUNT(*) as total FROM productos WHERE activo=1 AND negocio_id=?`, [negocio_id]);
    const [stockBajo] = await pool.query(`SELECT * FROM productos WHERE stock <= stock_minimo AND activo=1 AND negocio_id=?`, [negocio_id]);
    const [top] = await pool.query(`SELECT p.nombre, SUM(dv.cantidad) as vendidos FROM detalle_ventas dv JOIN productos p ON dv.producto_id=p.id WHERE p.negocio_id=? GROUP BY p.id ORDER BY vendidos DESC LIMIT 5`, [negocio_id]);
    res.json({ ventasHoy: ventasHoy[0].total, totalProductos: productos[0].total, stockBajo, topVendidos: top });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/productos', async (req, res) => {
  try {
    const negocio_id = req.query.negocio_id || 1;
    const [rows] = await pool.query(`SELECT p.*, c.nombre as categoria, ROUND(((p.precio_venta - p.precio_compra)/p.precio_compra*100),2) as margen FROM productos p LEFT JOIN categorias c ON p.categoria_id=c.id WHERE p.activo=1 AND p.negocio_id=? ORDER BY p.nombre`, [negocio_id]);
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ===== PRODUCTOS PREMIUM - CON FOTO + CODIGO DE BARRAS + IGV - CORREGIDO =====
app.post('/api/productos', async (req, res) => {
  let { codigo_barras, nombre, descripcion, categoria_id, proveedor_id, precio_compra, precio_venta, stock, stock_minimo, negocio_id, tipo_igv, imagen } = req.body;
  try {
    // ARREGLO: Si viene vacio '' lo pasamos a null, asi no da error de categoria_id
    if(!categoria_id) categoria_id = null;
    if(!proveedor_id) proveedor_id = null;
    if(!codigo_barras) codigo_barras = null;
    if(!descripcion) descripcion = null;
    if(!imagen) imagen = null;
    const [r] = await pool.query(`INSERT INTO productos (codigo_barras,nombre,descripcion,categoria_id,proveedor_id,precio_compra,precio_venta,stock,stock_minimo,activo,negocio_id,tipo_igv,imagen) VALUES (?,?,?,?,?,?,?,?,?,1,?,?,?)`, [codigo_barras, nombre, descripcion, categoria_id, proveedor_id, precio_compra, precio_venta, stock, stock_minimo, negocio_id || 1, tipo_igv || 'gravado', imagen]);
    res.json({ id: r.insertId, mensaje: 'Producto creado' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// CORREGIDO: Ahora verifica que el producto sea de TU negocio + tipo_igv + foto + codigo
app.put('/api/productos/:id', async (req,res)=>{
  try{
    let {nombre,precio_compra,precio_venta,stock,stock_minimo,categoria_id, negocio_id, tipo_igv, imagen, codigo_barras} = req.body;
    if(!categoria_id) categoria_id = null;
    if(!codigo_barras) codigo_barras = null;
    if(!imagen) imagen = null;
    const [r] = await pool.query("UPDATE productos SET nombre=?,precio_compra=?,precio_venta=?,stock=?,stock_minimo=?,categoria_id=?,tipo_igv=?,imagen=?,codigo_barras=? WHERE id=? AND negocio_id=?",[nombre,precio_compra,precio_venta,stock,stock_minimo,categoria_id, tipo_igv || 'gravado', imagen, codigo_barras, req.params.id, negocio_id]);
    if(r.affectedRows===0) return res.status(404).json({error:'No puedes editar un producto que no es tuyo'});
    res.json({ok:true});
  }catch(e){res.status(500).json({error:e.message})}
});

app.delete('/api/productos/:id', async (req,res)=>{
  try{
    const negocio_id = req.query.negocio_id || req.body.negocio_id;
    const [r] = await pool.query("UPDATE productos SET activo=0 WHERE id=? AND negocio_id=?",[req.params.id, negocio_id]);
    if(r.affectedRows===0) return res.status(404).json({error:'No puedes eliminar un producto que no es tuyo'});
    res.json({ok:true});
  }catch(e){res.status(500).json({error:e.message})}
});

app.post('/api/productos/:id/ajuste', async (req,res)=>{
  try{
    const {cantidad_nueva, motivo, usuario} = req.body;
    const [p]=await pool.query("SELECT stock FROM productos WHERE id=?",[req.params.id]);
    const stock_anterior = p[0].stock;
    await pool.query("UPDATE productos SET stock=? WHERE id=?",[cantidad_nueva, req.params.id]);
    await pool.query("INSERT INTO ajustes_stock (producto_id, stock_anterior, stock_nuevo, motivo, usuario) VALUES (?,?,?,?,?)",[req.params.id, stock_anterior, cantidad_nueva, motivo, usuario||'admin']);
    res.json({ok:true});
  }catch(e){res.status(500).json({error:e.message})}
});

// ===== VENTAS CON COMPROBANTES + IGV GRAVADO / EXONERADO / INAFECTO - CORREGIDO =====
app.post('/api/ventas', async (req, res) => {
  const { cliente_id, usuario_id, items, descuento = 0, metodo_pago, monto_recibido, negocio_id, tipo_comprobante='ticket', cliente_doc='', cliente_nombre='' } = req.body;
  if(!items || items.length===0) return res.status(400).json({error:'Carrito vacío'});
  if(!negocio_id) return res.status(400).json({error:'Falta negocio_id'});

  if(tipo_comprobante==='boleta' && (!cliente_doc || cliente_doc.length!==8)) return res.status(400).json({error:'Boleta necesita DNI de 8 dígitos'});
  if(tipo_comprobante==='factura' && (!cliente_doc || cliente_doc.length!==11)) return res.status(400).json({error:'Factura necesita RUC de 11 dígitos'});
  if(tipo_comprobante==='factura' && !cliente_nombre) return res.status(400).json({error:'Factura necesita Razón Social'});

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    let subtotalTotal = 0, igvTotal = 0, totalConIGV = 0;

    for (const it of items) {
      const [prod] = await conn.query(`SELECT * FROM productos WHERE id=? AND negocio_id=? FOR UPDATE`, [it.producto_id, negocio_id]);
      if (!prod[0] || prod[0].stock < it.cantidad) throw new Error(`Stock insuficiente: ${prod[0]?.nombre || it.producto_id}`);
      
      let precio = Number(it.precio_unitario);
      let tipo = prod[0].tipo_igv || 'gravado';
      let subUnit, igvUnit;
      if(tipo==='gravado'){ subUnit = precio / 1.18; igvUnit = precio - subUnit; }
      else { subUnit = precio; igvUnit = 0; }

      subtotalTotal += subUnit * it.cantidad;
      igvTotal += igvUnit * it.cantidad;
      totalConIGV += precio * it.cantidad;
    }

    const total = totalConIGV - Number(descuento||0);
    const vuelto = monto_recibido ? Number(monto_recibido) - total : 0;

    const [venta] = await conn.query(`INSERT INTO ventas (cliente_id, usuario_id, subtotal, igv, descuento, total, metodo_pago, monto_recibido, vuelto, negocio_id, tipo_comprobante, cliente_doc, cliente_nombre) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, [cliente_id || null, usuario_id || 1, subtotalTotal, igvTotal, descuento, total, metodo_pago || 'Efectivo', monto_recibido || total, vuelto, negocio_id || 1, tipo_comprobante, cliente_doc || null, cliente_nombre || null]);

    for (const it of items) {
      await conn.query(`INSERT INTO detalle_ventas (venta_id, producto_id, cantidad, precio_unitario, subtotal) VALUES (?,?,?,?,?)`, [venta.insertId, it.producto_id, it.cantidad, it.precio_unitario, it.cantidad * it.precio_unitario]);
      await conn.query(`UPDATE productos SET stock = stock - ? WHERE id=?`, [it.cantidad, it.producto_id]);
    }
    await conn.commit();
    res.json({ venta_id: venta.insertId, total, subtotal: subtotalTotal, igv: igvTotal, vuelto, tipo_comprobante, mensaje: 'Venta registrada y stock descontado ✅' });
  } catch (e) {
    await conn.rollback();
    res.status(400).json({ error: e.message });
  } finally { conn.release(); }
});

// VER TODAS LAS VENTAS DE MI NEGOCIO - PARA HISTORIAL
app.get('/api/ventas', async (req,res)=>{
  try{
    const negocio_id = req.query.negocio_id || 1;
    const [rows] = await pool.query('SELECT * FROM ventas WHERE negocio_id=? ORDER BY fecha DESC LIMIT 100', [negocio_id]);
    res.json(rows);
  }catch(e){ res.status(500).json({error:e.message}); }
});

// VER UNA VENTA CON SUS PRODUCTOS - PARA IMPRIMIR TICKET / BOLETA / FACTURA
app.get('/api/ventas/:id', async (req,res)=>{
  try{
    const [v] = await pool.query('SELECT * FROM ventas WHERE id=?', [req.params.id]);
    if(v.length===0) return res.status(404).json({error:'Venta no encontrada'});
    const [items] = await pool.query('SELECT dv.*, p.nombre FROM detalle_ventas dv JOIN productos p ON p.id=dv.producto_id WHERE dv.venta_id=?', [req.params.id]);
    res.json({venta:v[0], items});
  }catch(e){ res.status(500).json({error:e.message}); }
});

// ===== CLIENTES GUARDADOS - PASO 5 =====
app.get('/api/clientes', async (req,res)=>{
  try{
    const negocio_id = req.query.negocio_id || 1;
    const [rows] = await pool.query("SELECT * FROM clientes WHERE negocio_id=? ORDER BY nombre", [negocio_id]);
    res.json(rows);
  }catch(e){ res.status(500).json({error:e.message}); }
});

app.post('/api/clientes', async (req,res)=>{
  try{
    const { nombre, doc, tipo_doc, telefono, negocio_id } = req.body;
    if(!nombre || !doc || !negocio_id) return res.status(400).json({error:'Falta nombre, doc y negocio_id'});
    const [r] = await pool.query("INSERT INTO clientes (nombre, doc, tipo_doc, telefono, negocio_id) VALUES (?,?,?,?,?)", [nombre, doc, tipo_doc || 'DNI', telefono || null, negocio_id]);
    res.json({id: r.insertId, mensaje:'Cliente guardado ✅'});
  }catch(e){ res.status(500).json({error:e.message}); }
});

app.delete('/api/clientes/:id', async (req,res)=>{
  try{
    const negocio_id = req.query.negocio_id;
    const [r] = await pool.query("DELETE FROM clientes WHERE id=? AND negocio_id=?", [req.params.id, negocio_id]);
    if(r.affectedRows===0) return res.status(404).json({error:'No se encontró'});
    res.json({ok:true});
  }catch(e){ res.status(500).json({error:e.message}); }
});

// ===== LOGIN REAL CON NEGOCIOS - PARA ALQUILAR =====
app.post('/api/login', async (req, res) => {
  const { email, password } = req.body;
  try {
    const [rows] = await pool.query("SELECT * FROM negocios WHERE email=? AND password=? AND activo=1", [email, password]);
    if (rows.length === 0) return res.status(401).json({ error: 'Correo o contraseña incorrectos' });
    const n = rows[0];
    res.json({ ok: true, negocio: { id: n.id, nombre_negocio: n.nombre_negocio, dueno: n.dueno, email: n.email, tipo_negocio: n.tipo_negocio || 'general' } });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// REGISTRAR NUEVO NEGOCIO - PARA ALQUILAR - CON TIPO DE NEGOCIO
app.post('/api/negocios', async (req, res) => {
  const { nombre_negocio, dueno, email, password, telefono, tipo_negocio } = req.body;
  try {
    const [r] = await pool.query("INSERT INTO negocios (nombre_negocio, dueno, email, password, telefono, tipo_negocio) VALUES (?,?,?,?,?,?)", [nombre_negocio, dueno, email, password, telefono || null, tipo_negocio || 'general']);
    const negocio_id = r.insertId;
    const plantillas = {
      bodega: ['Bebidas','Snacks','Lácteos','Abarrotes','Limpieza'],
      ropa: ['Polos','Pantalones','Casacas','Zapatillas','Accesorios'],
      celulares: ['Celulares','Accesorios','Fundas','Cargadores','Repuestos'],
      comida: ['Platos','Bebidas','Postres','Combos','Extras'],
      ferreteria: ['Herramientas','Pinturas','Tornillos','Eléctricos','Plomería'],
      farmacia: ['Medicinas','Vitaminas','Cuidado Personal','Bebés','Primeros Auxilios'],
      general: ['General','Ofertas','Nuevos']
    };
    const cats = plantillas[tipo_negocio] || plantillas.general;
    for(let c of cats){
      await pool.query("INSERT INTO categorias (nombre, negocio_id) VALUES (?,?)", [c, negocio_id]);
    }
    res.json({ id: negocio_id, mensaje: 'Negocio creado ✅ con sus categorías' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/negocios', async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT id, nombre_negocio, dueno, email, telefono, plan, activo, fecha_registro, tipo_negocio FROM negocios");
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/dashboard/stats', async (req, res) => {
  try {
    const negocio_id = req.query.negocio_id || 1;
    const [ventasHoy] = await pool.query("SELECT COUNT(*) as total, COALESCE(SUM(total),0) as monto FROM ventas WHERE DATE(fecha) = CURDATE() AND negocio_id=?", [negocio_id]);
    const [ventasMes] = await pool.query("SELECT COUNT(*) as total, COALESCE(SUM(total),0) as monto FROM ventas WHERE MONTH(fecha)=MONTH(CURDATE()) AND negocio_id=?", [negocio_id]);
    const [bajoStock] = await pool.query("SELECT * FROM productos WHERE stock <= stock_minimo AND activo=1 AND negocio_id=?", [negocio_id]);
    const [top] = await pool.query("SELECT p.nombre, SUM(dv.cantidad) as vendidos FROM detalle_ventas dv JOIN productos p ON p.id=dv.producto_id WHERE p.negocio_id=? GROUP BY p.id ORDER BY vendidos DESC LIMIT 5", [negocio_id]);
    const [ultimas] = await pool.query("SELECT * FROM ventas WHERE negocio_id=? ORDER BY id DESC LIMIT 10", [negocio_id]);
    const [porCategoria] = await pool.query("SELECT c.nombre, COUNT(p.id) as total FROM categorias c LEFT JOIN productos p ON p.categoria_id=c.id AND p.negocio_id=? WHERE c.negocio_id=? OR c.negocio_id IS NULL GROUP BY c.id", [negocio_id, negocio_id]);
    res.json({ ventasHoy: ventasHoy[0], ventasMes: ventasMes[0], bajoStock, top, ultimas, porCategoria });
  } catch(e){ res.status(500).json({ error: e.message }); }
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`✅ BachStore API en http://localhost:${PORT}`));