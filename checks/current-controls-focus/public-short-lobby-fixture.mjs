import {once} from 'node:events';
import {makePublicBeta} from '../../deploy/public-beta.mjs';

const app=makePublicBeta({secure:false});
process.once('SIGTERM',()=>void app.stop());
app.listen(0,'127.0.0.1');
await once(app,'listening');
console.log(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port}));
