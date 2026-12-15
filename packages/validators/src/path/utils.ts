import path from 'path'

export const isSafePath = (absPath: string, basePath: string): boolean => {
  // check for poison null bytes
  if (absPath.indexOf('\0') !== -1) {
    return false
  }
  // check for backslashes
  if (absPath.indexOf('\\') !== -1) {
    return false
  }

  // check for dot segments, even if they don't normalize to anything
  if (absPath.includes('..')) {
    return false
  }

  // check that the path is the base path or lies under it across a separator boundary,
  // so a sibling like `/var/www-private` is not accepted for base path `/var/www`
  const relativePath = path.relative(basePath, absPath)
  return !path.isAbsolute(relativePath) && relativePath !== '..' && !relativePath.startsWith(`..${path.sep}`)
}
