import axios from "axios";
import { getFynamicsToken } from "./fynamicsAuth";

export async function fynamicsGet<T>(
  path: string,
  params?: Record<string, any>
): Promise<T> {
  const token = await getFynamicsToken();

  const res = await axios.get(
    `${process.env.FYNAMICS_BASE_URL}${path}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      params,
      timeout: 10000,
    }
  );

  return res.data;
}
