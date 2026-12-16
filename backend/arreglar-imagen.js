require('dotenv').config({ path: __dirname + '/.env' });
const mysql = require('mysql2/promise');
async function arreglar(){
  const pool = mysql.createPool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    port: process.env.DB_PORT || 3306,
  });
  console.log('Conectando...');
  try{
    await pool.query("ALTER TABLE productos ADD COLUMN imagen LONGTEXT");
    console.log('✅ Columna imagen CREADA!');
  }catch(e){
    if(e.message.includes('Duplicate')){
      console.log('Ya existía, la agrando...');
      await pool.query("ALTER TABLE productos MODIFY COLUMN imagen LONGTEXT");
      console.log('✅ Columna imagen AGRANDADA!');
    } else {
      console.log('ERROR:', e.message);
    }
  }
  // También arreglamos tipo_igv y codigo_barras por si faltan
  try{ await pool.query("ALTER TABLE productos ADD COLUMN tipo_igv VARCHAR(20) DEFAULT 'gravado'"); console.log('✅ tipo_igv creado'); }catch(e){}
  try{ await pool.query("ALTER TABLE productos ADD COLUMN codigo_barras VARCHAR(50)"); console.log('✅ codigo_barras creado'); }catch(e){}
  console.log('✅ LISTO! Ya puedes subir fotos');
  process.exit(0);
}
arreglar();