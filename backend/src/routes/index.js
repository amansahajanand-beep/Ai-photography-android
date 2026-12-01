import { Router } from 'express';
import { getCategories, getCategoryById } from '../controllers/category.controller.js';
import { getImages, getImageById } from '../controllers/image.controller.js';

const router = Router();

router.get('/categories', getCategories);
router.get('/categories/:id', getCategoryById);
router.get('/images', getImages);
router.get('/images/:id', getImageById);

export default router;