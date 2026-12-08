import { Router } from 'express';
import { healthRouter } from './health.route.js';
import { authRouter } from './auth.route.js';
import { studentRouter } from './student.route.js';
import { groupRouter } from './group.route.js';
import { gradeRouter } from './grade.route.js';
import { requestRouter } from './request.route.js';
import { teacherRouter } from './teacher.route.js';
import { jefeRouter } from './jefe.route.js';
import { jefeGestionRouter } from './jefe.gestion.route.js';
import { jefeInscripcionesRouter } from './jefe.inscripciones.route.js';
import { jefeListaRouter } from './jefe.lista.route.js';
import { adminRouter } from './admin.route.js';

export const apiRouter = Router();

apiRouter.use(healthRouter);
apiRouter.use(authRouter);
apiRouter.use(studentRouter);
apiRouter.use(groupRouter);
apiRouter.use(gradeRouter);
apiRouter.use(requestRouter);
apiRouter.use(teacherRouter);
apiRouter.use(jefeRouter);
apiRouter.use(jefeGestionRouter);
apiRouter.use(jefeInscripcionesRouter);
apiRouter.use(jefeListaRouter);
apiRouter.use(adminRouter);
