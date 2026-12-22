// Indices into the built-in prompt bank. The order determines the starting dialect.
export const labels = { M: '普通话', C: '粤语', S: '川渝话' };
export const dialects = Object.keys(labels);
export const promptIds = [0, 1, 5, 9, 19, 23];

export const tasks = [];
for (let t = 1; t <= 4; t++) {
  for (const [i, p] of promptIds.entries()) {
    for (const [j, start] of dialects.entries()) {
      const chain = i % dialects.length === j;
      if (t > 1 && !chain) continue;
      const d = dialects[(j + t - 1) % dialects.length];
      tasks.push({ p, start, t, d, chain });
    }
  }
}
