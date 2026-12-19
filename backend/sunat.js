const fs=require('fs'),forge=require('node-forge'),AdmZip=require('adm-zip');
const {SignedXml}=require('xml-crypto');
const E=process.env,f2=n=>Number(n).toFixed(2);
const esc=s=>String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;');
function partes(v){
 const docTipo=v.cliente_doc&&v.cliente_doc.length===11?'6':(v.cliente_doc&&v.cliente_doc.length===8?'1':'0');
 const docNum=v.cliente_doc||'00000000',docNom=esc(v.cliente_nombre||'CLIENTE VARIOS');
 const grav=v.items.filter(i=>i.tipo_igv==='gravado'),exo=v.items.filter(i=>i.tipo_igv!=='gravado');
 const baseG=grav.reduce((s,i)=>s+i.base,0),baseE=exo.reduce((s,i)=>s+i.base,0);
 let sub='';
 if(grav.length)sub+=`<cac:TaxSubtotal><cbc:TaxableAmount currencyID="PEN">${f2(baseG)}</cbc:TaxableAmount><cbc:TaxAmount currencyID="PEN">${f2(v.igv)}</cbc:TaxAmount><cac:TaxCategory><cbc:ID>S</cbc:ID><cac:TaxScheme><cbc:ID>1000</cbc:ID><cbc:Name>IGV</cbc:Name><cbc:TaxTypeCode>VAT</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal>`;
 if(exo.length)sub+=`<cac:TaxSubtotal><cbc:TaxableAmount currencyID="PEN">${f2(baseE)}</cbc:TaxableAmount><cbc:TaxAmount currencyID="PEN">0.00</cbc:TaxAmount><cac:TaxCategory><cbc:ID>E</cbc:ID><cac:TaxScheme><cbc:ID>9997</cbc:ID><cbc:Name>EXO</cbc:Name><cbc:TaxTypeCode>VAT</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal>`;
 const proveedor=`<cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="6">${E.SUNAT_RUC}</cbc:ID></cac:PartyIdentification><cac:PartyLegalEntity><cbc:RegistrationName>${esc(E.SUNAT_RAZON_SOCIAL||'MI EMPRESA')}</cbc:RegistrationName><cac:RegistrationAddress><cbc:AddressTypeCode>0000</cbc:AddressTypeCode></cac:RegistrationAddress></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>`;
 const cliente=`<cac:AccountingCustomerParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="${docTipo}">${docNum}</cbc:ID></cac:PartyIdentification><cac:PartyLegalEntity><cbc:RegistrationName>${docNom}</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty>`;
 const impuesto=`<cac:TaxTotal><cbc:TaxAmount currencyID="PEN">${f2(v.igv)}</cbc:TaxAmount>${sub}</cac:TaxTotal>`;
 const total=`<cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="PEN">${f2(v.subtotal)}</cbc:LineExtensionAmount><cbc:TaxInclusiveAmount currencyID="PEN">${f2(v.total)}</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="PEN">${f2(v.total)}</cbc:PayableAmount></cac:LegalMonetaryTotal>`;
 return {proveedor,cliente,impuesto,total};
}
function lineasXml(v,etiqueta,cantidadTag){
 return v.items.map((i,n)=>{const g=i.tipo_igv==='gravado';return `<cac:${etiqueta}><cbc:ID>${n+1}</cbc:ID><cbc:${cantidadTag} unitCode="NIU">${i.cantidad}</cbc:${cantidadTag}><cbc:LineExtensionAmount currencyID="PEN">${f2(i.base)}</cbc:LineExtensionAmount><cac:PricingReference><cac:AlternativeConditionPrice><cbc:PriceAmount currencyID="PEN">${f2(i.precio_unitario)}</cbc:PriceAmount><cbc:PriceTypeCode>01</cbc:PriceTypeCode></cac:AlternativeConditionPrice></cac:PricingReference><cac:TaxTotal><cbc:TaxAmount currencyID="PEN">${f2(i.igv)}</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxableAmount currencyID="PEN">${f2(i.base)}</cbc:TaxableAmount><cbc:TaxAmount currencyID="PEN">${f2(i.igv)}</cbc:TaxAmount><cac:TaxCategory><cbc:ID>${g?'S':'E'}</cbc:ID><cbc:Percent>${g?'18.00':'0.00'}</cbc:Percent><cbc:TaxExemptionReasonCode>${g?'10':'20'}</cbc:TaxExemptionReasonCode><cac:TaxScheme><cbc:ID>${g?'1000':'9997'}</cbc:ID><cbc:Name>${g?'IGV':'EXO'}</cbc:Name><cbc:TaxTypeCode>VAT</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal><cac:Item><cbc:Description>${esc(i.nombre)}</cbc:Description></cac:Item><cac:Price><cbc:PriceAmount currencyID="PEN">${f2(i.base/i.cantidad)}</cbc:PriceAmount></cac:Price></cac:${etiqueta}>`}).join('');
}
async function firmarYEnviar(xml,nombre){
 const p12=forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer((E.CERT_P12_BASE64?Buffer.from(E.CERT_P12_BASE64,'base64').toString('binary'):fs.readFileSync('certificado.p12','binary'))),E.CERT_CLAVE||E.SUNAT_CERT_CLAVE||E.CERTIFICADO_CLAVE);
 const kb=p12.getBags({bagType:forge.pki.oids.pkcs8ShroudedKeyBag})[forge.pki.oids.pkcs8ShroudedKeyBag][0];
 const cb=p12.getBags({bagType:forge.pki.oids.certBag})[forge.pki.oids.certBag][0];
 const sig=new SignedXml({privateKey:forge.pki.privateKeyToPem(kb.key),publicCert:forge.pki.certificateToPem(cb.cert),signatureAlgorithm:'http://www.w3.org/2000/09/xmldsig#rsa-sha1',canonicalizationAlgorithm:'http://www.w3.org/2001/10/xml-exc-c14n#'});
 sig.addReference({xpath:"/*",transforms:['http://www.w3.org/2000/09/xmldsig#enveloped-signature','http://www.w3.org/2001/10/xml-exc-c14n#'],digestAlgorithm:'http://www.w3.org/2000/09/xmldsig#sha1',isEmptyUri:true});
 sig.computeSignature(xml,{location:{reference:"//*[local-name(.)='ExtensionContent']",action:'append'}});
 const zip=new AdmZip();
 zip.addFile(nombre,Buffer.from(sig.getSignedXml()));
 const soap=`<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ser="http://service.sunat.gob.pe" xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd"><soapenv:Header><wsse:Security><wsse:UsernameToken><wsse:Username>${E.SUNAT_RUC+E.SUNAT_USUARIO_SOL}</wsse:Username><wsse:Password>${E.SUNAT_CLAVE_SOL}</wsse:Password></wsse:UsernameToken></wsse:Security></soapenv:Header><soapenv:Body><ser:sendBill><fileName>${nombre.replace('.xml','.zip')}</fileName><contentFile>${zip.toBuffer().toString('base64')}</contentFile></ser:sendBill></soapenv:Body></soapenv:Envelope>`;
 const r=await fetch(E.SUNAT_URL||'https://e-beta.sunat.gob.pe/ol-ti-itcpfegem-beta/billService',{method:'POST',headers:{'Content-Type':'text/xml;charset=UTF-8'},body:soap});
 const t=await r.text(),m=t.match(/<applicationResponse>([^<]+)<\/applicationResponse>/);
 if(!m)throw new Error(t.slice(0,500));
 const cdr=new AdmZip(Buffer.from(m[1],'base64')).getEntries().find(e=>e.entryName.endsWith('.xml')).getData().toString();
 const desc=(cdr.match(/<cbc:Description>([^<]+)/)||[])[1],cod=(cdr.match(/<cbc:ResponseCode>([^<]+)/)||[])[1];
 return {codigo:cod,descripcion:desc};
}
async function emitirSunat(v){
 const tipo=v.tipo==='factura'?'01':'03',serie=v.tipo==='factura'?'F001':'B001';
 const id=serie+'-'+v.correlativo,fecha=new Date().toISOString().slice(0,10);
 const p=partes(v);
 const xml=`<?xml version="1.0" encoding="UTF-8"?><Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2"><ext:UBLExtensions><ext:UBLExtension><ext:ExtensionContent></ext:ExtensionContent></ext:UBLExtension></ext:UBLExtensions><cbc:UBLVersionID>2.1</cbc:UBLVersionID><cbc:CustomizationID>2.0</cbc:CustomizationID><cbc:ID>${id}</cbc:ID><cbc:IssueDate>${fecha}</cbc:IssueDate><cbc:InvoiceTypeCode listID="0101">${tipo}</cbc:InvoiceTypeCode><cbc:DocumentCurrencyCode>PEN</cbc:DocumentCurrencyCode>${p.proveedor}${p.cliente}${p.impuesto}${p.total}${lineasXml(v,'InvoiceLine','InvoicedQuantity')}</Invoice>`;
 const r=await firmarYEnviar(xml,`${E.SUNAT_RUC}-${tipo}-${id}.xml`);
 return {serie,correlativo:v.correlativo,...r};
}
async function emitirNotaCredito(v){
 const serie=v.tipo_original==='factura'?'FC01':'BC01';
 const tipoOriginal=v.tipo_original==='factura'?'01':'03';
 const id=serie+'-'+v.correlativo,fecha=new Date().toISOString().slice(0,10);
 const idOriginal=v.serie_original+'-'+v.correlativo_original;
 const p=partes(v);
 const xml=`<?xml version="1.0" encoding="UTF-8"?><CreditNote xmlns="urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2"><ext:UBLExtensions><ext:UBLExtension><ext:ExtensionContent></ext:ExtensionContent></ext:UBLExtension></ext:UBLExtensions><cbc:UBLVersionID>2.1</cbc:UBLVersionID><cbc:CustomizationID>2.0</cbc:CustomizationID><cbc:ID>${id}</cbc:ID><cbc:IssueDate>${fecha}</cbc:IssueDate><cbc:DocumentCurrencyCode>PEN</cbc:DocumentCurrencyCode><cac:DiscrepancyResponse><cbc:ReferenceID>${idOriginal}</cbc:ReferenceID><cbc:ResponseCode>01</cbc:ResponseCode><cbc:Description>ANULACION DE LA OPERACION</cbc:Description></cac:DiscrepancyResponse><cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${idOriginal}</cbc:ID><cbc:DocumentTypeCode>${tipoOriginal}</cbc:DocumentTypeCode></cac:InvoiceDocumentReference></cac:BillingReference>${p.proveedor}${p.cliente}${p.impuesto}${p.total}${lineasXml(v,'CreditNoteLine','CreditedQuantity')}</CreditNote>`;
 const r=await firmarYEnviar(xml,`${E.SUNAT_RUC}-07-${id}.xml`);
 return {serie,correlativo:v.correlativo,...r};
}
module.exports={emitirSunat,emitirNotaCredito};