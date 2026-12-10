// Which build this is. false here (self-hosted, this public repository); the hosted
// service at upsideboard.com sets it to true in its own copy of this folder. Plain
// constant, no env: read by both the client and the server.
export const CLOUD = false;
