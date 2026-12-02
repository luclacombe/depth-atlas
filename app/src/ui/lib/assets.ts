// Where the static images live under public/ (engine.md §11, U7): each look on fixture b (a 256 px tile and a 768 px
// hero), each model's example output, and the home page's pipeline cards.
export const lookImage = (assets: string, look: string, big = false) =>
  `${assets}looks/${look}${big ? '-768' : ''}.webp`;
export const modelImage = (assets: string, model: string) => `${assets}models/${model}.webp`;
export const pipelineImage = (assets: string, field: string) => `${assets}pipeline/${field}.webp`;
