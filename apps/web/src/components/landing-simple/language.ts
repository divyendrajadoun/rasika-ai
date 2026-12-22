import { createContext, useContext } from "react";

export const Hindi = createContext(false);
export function useCopy() {
  const hindi = useContext(Hindi);
  return (english: string, translated: string) => (hindi ? translated : english);
}
