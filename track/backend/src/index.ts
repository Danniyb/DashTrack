import { app } from './app';
import { config } from './config';

app.listen(config.port, () => console.log(`DashTrack API on http://localhost:${config.port}`));
