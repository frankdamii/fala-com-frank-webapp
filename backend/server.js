require('dotenv').config();
const express = require('express');
const path = require('path');
const admin = require('firebase-admin');
const paypal = require('@paypal/checkout-server-sdk');
const nodemailer = require('nodemailer');

// --- Configuración de PayPal ---
const PAYPAL_CLIENT_ID = process.env.PAYPAL_CLIENT_ID;
const PAYPAL_CLIENT_SECRET = process.env.PAYPAL_CLIENT_SECRET;
const environment = new paypal.core.SandboxEnvironment(PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET);
const client = new paypal.core.PayPalHttpClient(environment);

// --- Configuración de Nodemailer ---
const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS
    }
});

// --- Conexión a Firebase ---
const serviceAccount = require('./serviceAccountKey.json');
admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});
const db = admin.firestore();

// --- Definiciones de Paquetes y Capacidad ---
const PACKAGES = {
    online_grupal: { name: "Paquete Online Grupal", price: 1500, capacity: 7 },
    presencial_grupal: { name: "Paquete Presencial Grupal", price: 2000, capacity: 4 },
    privado_premium: { name: "Privado Premium", price: 3000, capacity: 1 }
};
const TOTAL_CAPACITY = 12;
const MZN_TO_USD_RATE = 0.015;

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json()); 
app.use(express.static(path.join(__dirname, '..', 'public')));

// --- API Endpoints ---

// GET: Obtener el estado de las plazas
app.get('/api/plazas', async (req, res) => {
    try {
        const inscripcionesSnapshot = await db.collection('inscripciones').get();
        
        const plazasOcupadasPorPaquete = { online_grupal: 0, presencial_grupal: 0, privado_premium: 0 };
        let totalPlazasOcupadas = 0;

        inscripcionesSnapshot.forEach(doc => {
            const data = doc.data();
            if (data.packageType && plazasOcupadasPorPaquete.hasOwnProperty(data.packageType)) {
                const numCursos = data.courses ? data.courses.length : 1;
                const slotsParaEstaInscripcion = (data.packageType === 'privado_premium') ? 1 : numCursos;
                plazasOcupadasPorPaquete[data.packageType] += slotsParaEstaInscripcion;
                totalPlazasOcupadas += slotsParaEstaInscripcion;
            }
        });

        res.json({
            plazasOcupadas: {
                total: totalPlazasOcupadas,
                ...plazasOcupadasPorPaquete
            },
            limites: {
                total: TOTAL_CAPACITY,
                online_grupal: PACKAGES.online_grupal.capacity,
                presencial_grupal: PACKAGES.presencial_grupal.capacity,
                privado_premium: PACKAGES.privado_premium.capacity
            }
        });
    } catch (error) {
        console.error("Error al obtener las plazas:", error);
        res.status(500).json({ error: "Error al obtener las plazas" });
    }
});

// POST: Registrar una nueva inscripción
app.post('/api/inscripcion', async (req, res) => {
    const nuevaInscripcion = req.body;
    const { packageType, courses, name, email } = nuevaInscripcion;

    if (!packageType || !PACKAGES[packageType]) {
        return res.status(400).json({ message: "Paquete no válido." });
    }

    try {
        const inscripcionId = await db.runTransaction(async (transaction) => {
            const inscripcionesRef = db.collection('inscripciones');
            const snapshot = await transaction.get(inscripcionesRef);
            
            let currentTotalSlots = 0;
            let currentPackageSlots = { online_grupal: 0, presencial_grupal: 0, privado_premium: 0 };
            
            snapshot.forEach(doc => {
                const data = doc.data();
                const numCursos = data.courses ? data.courses.length : 1;
                const slots = (data.packageType === 'privado_premium') ? 1 : numCursos;
                currentTotalSlots += slots;
                if (data.packageType && currentPackageSlots.hasOwnProperty(data.packageType)) {
                    currentPackageSlots[data.packageType] += slots;
                }
            });

            const newSlotsToOccupy = (packageType === 'privado_premium') ? 1 : (courses ? courses.length : 1);

            if ((currentTotalSlots + newSlotsToOccupy) > TOTAL_CAPACITY) {
                throw new Error("No quedan suficientes plazas disponibles para esta inscripción.");
            }
            if ((currentPackageSlots[packageType] + newSlotsToOccupy) > PACKAGES[packageType].capacity) {
                throw new Error(`No quedan suficientes plazas en el paquete ${PACKAGES[packageType].name}.`);
            }

            const docRef = db.collection('inscripciones').doc();
            transaction.set(docRef, { ...nuevaInscripcion, estadoPago: 'pendiente', fechaCreacion: new Date() });
            return docRef.id;
        });

        // Enviar correos de notificación
        await transporter.sendMail({
            from: `"Fala com Frank" <${process.env.EMAIL_USER}>`,
            to: process.env.EMAIL_USER,
            subject: '¡Nueva pre-inscripción recibida! 🎉',
            html: `<h2>¡Hola Frank!</h2><p>Un nuevo estudiante se ha pre-inscrito:</p><ul><li><strong>Nombre:</strong> ${name}</li><li><strong>Email:</strong> ${email}</li><li><strong>Paquete:</strong> ${PACKAGES[packageType].name}</li></ul>`
        });
        await transporter.sendMail({
            from: `"Fala com Frank" <${process.env.EMAIL_USER}>`,
            to: email,
            subject: 'Confirmación de tu pre-inscripción en Fala com Frank',
            html: `<h2>¡Hola ${name}!</h2><p>Hemos recibido tu pre-inscripción. Tu plaza está reservada pendiente de pago. Sigue las instrucciones en la página para finalizar.</p><p>¡Nos vemos en clase!</p>`
        });
        
        res.status(201).json({ message: "Inscripción pre-registrada con éxito.", inscripcionId });

    } catch (error) {
        console.error("Error al procesar la inscripción:", error);
        res.status(400).json({ message: error.message });
    }
});

// POST: Crear orden de PayPal
app.post('/api/payments/create-paypal-order', async (req, res) => {
    const { inscripcionId } = req.body;
    try {
        const doc = await db.collection('inscripciones').doc(inscripcionId).get();
        if (!doc.exists) return res.status(404).json({ error: "Inscripción no encontrada" });
        
        const data = doc.data();
        const packageInfo = PACKAGES[data.packageType];
        const numCourses = data.courses.length;
        const subtotal = numCourses * packageInfo.price;
        const discount = (numCourses === 2) ? subtotal * 0.20 : 0;
        const totalMZN = subtotal - discount;
        const totalUSD = (totalMZN * MZN_TO_USD_RATE).toFixed(2);

        const request = new paypal.orders.OrdersCreateRequest();
        request.prefer("return=representation");
        request.requestBody({
            intent: 'CAPTURE',
            purchase_units: [{
                amount: { currency_code: 'USD', value: totalUSD },
                custom_id: inscripcionId
            }]
        });
        const order = await client.execute(request);
        res.json({ id: order.result.id });
    } catch (e) {
        console.error("Error creating PayPal order:", e);
        res.status(500).json({ error: e.message });
    }
});

// POST: Capturar pago de PayPal
app.post('/api/payments/capture-paypal-order', async (req, res) => {
    const { orderID } = req.body;
    const request = new paypal.orders.OrdersCaptureRequest(orderID);
    request.requestBody({});
    try {
        const capture = await client.execute(request);
        const inscripcionId = capture.result.purchase_units[0].custom_id;
        await db.collection('inscripciones').doc(inscripcionId).update({ 
            estadoPago: 'completado',
            paypalOrderId: orderID
        });
        res.json(capture);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// GET: Obtener reseñas aprobadas
app.get('/api/reseñas', async (req, res) => {
    try {
        const snapshot = await db.collection('reseñas').where('aprobada', '==', true).get();
        const reseñas = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        res.json(reseñas);
    } catch (error) {
        res.status(500).json({ error: "Error al obtener reseñas" });
    }
});

// POST: Guardar nueva reseña
app.post('/api/reseñas', async (req, res) => {
    try {
        await db.collection('reseñas').add({ ...req.body, fecha: new Date(), aprobada: false });
        res.status(201).json({ message: "Reseña enviada para aprobación. ¡Gracias!" });
    } catch (error) {
        res.status(500).json({ error: "Error al guardar la reseña" });
    }
});

// POST: Añadir a lista de espera
app.post('/api/lista-espera', async (req, res) => {
    try {
        await db.collection('listaEspera').add({ ...req.body, date: new Date() });
        res.status(201).json({ message: "Añadido a la lista de espera con éxito." });
    } catch (error) {
        res.status(500).json({ error: "Error al añadir a la lista de espera" });
    }
});

app.listen(PORT, () => {
    console.log(`Servidor corriendo en http://localhost:${PORT}`);
});
