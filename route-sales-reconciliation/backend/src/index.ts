import { app } from './app';
import { config } from './config';

app.listen(config.port, () => console.log(`Route Sales and Cash Reconciliation API on http://localhost:${config.port}`));
