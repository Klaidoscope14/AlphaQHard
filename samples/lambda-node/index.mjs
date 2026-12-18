// Sample customer app with no AI at all (Node.js, AWS Lambda). The Connect
// wizard should find no AI clues here and leave it unticked.
export const handler = async (event) => {
  const width = Number(event?.width ?? 800);
  return { resized: true, width: Math.min(width, 1200) };
};
