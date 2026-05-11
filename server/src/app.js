/* Express app wiring for API routes, security middleware, and auth rate limiting. */
import express from 'express';
import cors from 'cors';
import bodyParser from 'body-parser';
import dotenv from 'dotenv';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'path';
import { fileURLToPath } from 'url';
import cityRoutes from './routes/cityRoutes.js';
import authRoutes from './routes/authRoutes.js';
import roadNetworkRoutes from './roadNetwork.js';
import adminRoutes from './routes/adminRoutes.js';
import { auditLogger } from './middleware/authMiddleware.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const app = express();
app.set('trust proxy', 1);

app.use(cors({
  origin: [
    'http://localhost:3000',
    'http://localhost:3001',
    'http://localhost:3002',
    'http://162.245.218.6:3000',
    'http://162.245.218.6:8070',
    'http://www.uridageoportal.com',
    'https://www.uridageoportal.com'
  ],
  methods: ['GET', 'POST'],
  credentials: true
}));

app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());
app.use(helmet({
  contentSecurityPolicy: false
}));
app.use(auditLogger);

const authLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
});

// Routes
app.use('/api', cityRoutes);
app.use('/api/auth', authLimiter, authRoutes);
app.use('/api/road-networks', roadNetworkRoutes);
app.use('/api/admin', adminRoutes);

const clientBuildPath = path.resolve(__dirname, '../../client/build');
app.use(express.static(clientBuildPath));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api')) {
    return next();
  }
  return res.sendFile(path.join(clientBuildPath, 'index.html'));
});

export default app;
