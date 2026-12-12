import imeiProblem from "./imei-problem";

/** Whether a serial number is an IMEI. */
const isValidImei = (value: string): boolean => imeiProblem(value) === null;

export default isValidImei;
