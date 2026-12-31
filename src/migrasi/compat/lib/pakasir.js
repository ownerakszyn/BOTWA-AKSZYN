import { softStub } from './_stub.js';
const api = softStub('pakasir');
export default api;
export const createPayment = (...args) => {
  throw new Error('API pembayaran pakasir belum dikonfigurasi di bot ini.');
};
export const checkPayment = createPayment;
export const cancelPayment = createPayment;
