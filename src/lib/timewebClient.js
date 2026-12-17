import { createTimewebClient } from "./timeweb";
export const timewebClient = createTimewebClient();
export const invokeFunction = (name, options) => timewebClient.invoke(name, options);
