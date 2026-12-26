export function snapshotGenerationProfile({ skills, targetRole, company, timeAvailable }) {
  return {
    skills: skills.filter((skill) => skill.name.trim()).map((skill) => ({ ...skill })),
    targetRole,
    company,
    timeAvailable,
  };
}

export function storeGenerationForDeepDive(storage, { projects, profile }) {
  storage.setItem('pp_projects', JSON.stringify(projects));
  storage.setItem('pp_profile', JSON.stringify(profile));
}
