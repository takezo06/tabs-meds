/** What each sealed value is bound to: opened anywhere else, it fails (contract, section 2). Usernames are lowercase. */
export const contexts = {
  password: (username: string) => `tabs/1/key/${username}/password`,
  recovery: (username: string) => `tabs/1/key/${username}/recovery`,
  privateKey: (username: string) => `tabs/1/key/${username}/private`,
  keyring: (username: string) => `tabs/1/key/${username}/keyring`,
  grant: (owner: string, caretaker: string) => `tabs/1/grant/${owner}/${caretaker}`,
  piece: (owner: string, pieceId: string, version: number) => `tabs/1/piece/${owner}/${pieceId}/${version}`,
}
