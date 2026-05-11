import app from './app.js';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import chainageRoutes from "./routes/chainage.js";//chainage

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const PORT = Number(process.env.PORT) || 8070;
app.use(chainageRoutes);//chainage

app.listen(PORT, () => {
  console.log(`✅ Server running on port ${PORT}`);
});
