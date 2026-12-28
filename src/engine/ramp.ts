/** Colour of glowing rock from cold (0) to white-hot (1+), in linear HDR. */
export const RAMP = `
vec3 ramp(float t) {
  t = max(t, 0.);
  vec3 c = mix(vec3(.012, .007, .008), vec3(.20, .012, .006), smoothstep(.05, .34, t));
  c = mix(c, vec3(.95, .10, .012), smoothstep(.28, .56, t));
  c = mix(c, vec3(1.75, .33, .025), smoothstep(.52, .80, t));
  return mix(c, vec3(3.0, 1.15, .20), smoothstep(.80, 1.15, t));
}`;
