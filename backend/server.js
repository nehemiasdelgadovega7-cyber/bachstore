const express = require('express');
const mysql = require('mysql2/promise');
const cors = require('cors');
const path = require('path');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  allowPublicKeyRetrieval: true
});

// ===== MOSTRAR TIENDA BONITA =====
app.use(express.static(path.join(__dirname, '../frontend')));
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/index.html'));
});

app.get('/api/dashboard', async (req, res) => {
  try {
    const [ventasHoy] = await pool.query(`SELECT IFNULL(SUM(total),0) as total FROM ventas WHERE DATE(fecha)=CURDATE()`);
    const [productos] = await pool.query(`SELECT COUNT(*) as total FROM productos WHERE activo=1`);
    const [stockBajo] = await pool.query(`SELECT * FROM productos WHERE stock <= stock_minimo AND activo=1`);
    const [top] = await pool.query(`SELECT p.nombre, SUM(dv.cantidad) as vendidos FROM detalle_ventas dv JOIN productos p ON dv.producto_id=p.id GROUP BY p.id ORDER BY vendidos DESC LIMIT 5`);
    res.json({ ventasHoy: ventasHoy[0].total, totalProductos: productos[0].total, stockBajo, topVendidos: top });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/productos', async (req, res) => {
  try {
    const [rows] = await pool.query(`SELECT p.*, c.nombre as categoria, ROUND(((p.precio_venta - p.precio_compra)/p.precio_compra*100),2) as margen FROM productos p LEFT JOIN categorias c ON p.categoria_id=c.id WHERE p.activo=1 ORDER BY p.nombre`);
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/productos', async (req, res) => {
  const { codigo_barras, nombre, descripcion, categoria_id, proveedor_id, precio_compra, precio_venta, stock, stock_minimo } = req.body;
  try {
    const [r] = await pool.query(`INSERT INTO productos (codigo_barras,nombre,descripcion,categoria_id,proveedor_id,precio_compra,precio_venta,stock,stock_minimo,activo) VALUES (?,?,?,?,?,?,?,?,?,1)`, [codigo_barras, nombre, descripcion || null, categoria_id, proveedor_id || null, precio_compra, precio_venta, stock, stock_minimo]);
    res.json({ id: r.insertId, mensaje: 'Producto creado' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.put('/api/productos/:id', async (req,res)=>{
  try{
    const {nombre,precio_compra,precio_venta,stock,stock_minimo,categoria_id} = req.body;
    await pool.query("UPDATE productos SET nombre=?,precio_compra=?,precio_venta=?,stock=?,stock_minimo=?,categoria_id=? WHERE id=?",[nombre,precio_compra,precio_venta,stock,stock_minimo,categoria_id,req.params.id]);
    res.json({ok:true});
  }catch(e){res.status(500).json({error:e.message})}
});

app.delete('/api/productos/:id', async (req,res)=>{
  try{ await pool.query("UPDATE productos SET activo=0 WHERE id=?",[req.params.id]); res.json({ok:true}); }catch(e){res.status(500).json({error:e.message})}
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

app.get('/api/categorias', async (req,res)=>{
  try{
    const [rows]=await pool.query("SELECT * FROM categorias"); res.json(rows);
  }catch(e){res.status(500).json({error:e.message})}
});

app.post('/api/ventas', async (req, res) => {
  const { cliente_id, usuario_id, items, descuento = 0, metodo_pago, monto_recibido } = req.body;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    let subtotalSinIGV = 0;
    for (const it of items) {
      const [prod] = await conn.query(`SELECT * FROM productos WHERE id=? FOR UPDATE`, [it.producto_id]);
      if (!prod[0] || prod[0].stock < it.cantidad) throw new Error(`Stock insuficiente: ${prod[0]?.nombre || it.producto_id}`);
      subtotalSinIGV += it.cantidad * it.precio_unitario;
    }
    const subtotal = subtotalSinIGV / 1.18;
    const igv = subtotalSinIGV - subtotal;
    const total = subtotalSinIGV - descuento;
    const vuelto = monto_recibido ? monto_recibido - total : 0;
    const [venta] = await conn.query(`INSERT INTO ventas (cliente_id, usuario_id, subtotal, igv, descuento, total, metodo_pago, monto_recibido, vuelto) VALUES (?,?,?,?,?,?,?,?,?)`, [cliente_id || null, usuario_id || 1, subtotal, igv, descuento, total, metodo_pago, monto_recibido, vuelto]);
    for (const it of items) {
      await conn.query(`INSERT INTO detalle_ventas (venta_id, producto_id, cantidad, precio_unitario, subtotal) VALUES (?,?,?,?,?)`, [venta.insertId, it.producto_id, it.cantidad, it.precio_unitario, it.cantidad * it.precio_unitario]);
      await conn.query(`UPDATE productos SET stock = stock - ? WHERE id=?`, [it.cantidad, it.producto_id]);
    }
    await conn.commit();
    res.json({ venta_id: venta.insertId, total, vuelto, mensaje: 'Venta registrada y stock descontado ✅' });
  } catch (e) {
    await conn.rollback();
    res.status(400).json({ error: e.message });
  } finally { conn.release(); }
});

const USUARIOS_DEMO = [
  { email: 'admin@bachstore.com', password: 'BachStore2026*', nombre: 'Admin BachStore', rol: 'SUPER_ADMIN' },
  { email: 'vendedor@bachstore.com', password: 'Vendedor123', nombre: 'Vendedor', rol: 'VENDEDOR' },
  { email: 'almacen@bachstore.com', password: 'Almacen123', nombre: 'Almacenero', rol: 'ALMACENERO' }
];

const jwt=require('jsonwebtoken');
const SECRET='BachStore2026Secreto';
app.post('/api/login', (req, res) => {
  const { email, password } = req.body;
  const user = USUARIOS_DEMO.find(u => u.email === email && u.password === password);
  if(!user) return res.status(401).json({ error: 'Correo o contraseña incorrectos' });
  const token=jwt.sign({email:user.email,rol:user.rol,nombre:user.nombre},SECRET,{expiresIn:'8h'});
  res.json({ ok: true, token, usuario: { nombre: user.nombre, email: user.email, rol: user.rol } });
});

app.get('/api/dashboard/stats', async (req, res) => {
  try {
    const [ventasHoy] = await pool.query("SELECT COUNT(*) as total, COALESCE(SUM(total),0) as monto FROM ventas WHERE DATE(fecha) = CURDATE()");
    const [ventasMes] = await pool.query("SELECT COUNT(*) as total, COALESCE(SUM(total),0) as monto FROM ventas WHERE MONTH(fecha)=MONTH(CURDATE())");
    const [bajoStock] = await pool.query("SELECT * FROM productos WHERE stock <= stock_minimo AND activo=1");
    const [top] = await pool.query("SELECT p.nombre, SUM(dv.cantidad) as vendidos FROM detalle_ventas dv JOIN productos p ON p.id=dv.producto_id GROUP BY p.id ORDER BY vendidos DESC LIMIT 5");
    const [ultimas] = await pool.query("SELECT * FROM ventas ORDER BY id DESC LIMIT 10");
    const [porCategoria] = await pool.query("SELECT c.nombre, COUNT(p.id) as total FROM categorias c LEFT JOIN productos p ON p.categoria_id=c.id GROUP BY c.id");
    res.json({ ventasHoy: ventasHoy[0], ventasMes: ventasMes[0], bajoStock, top, ultimas, porCategoria });
  } catch(e){ res.status(500).json({ error: e.message }); }
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`✅ BachStore API en http://localhost:${PORT}`));