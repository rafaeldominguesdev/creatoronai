// Programa que o Claude Code chama dentro do app. Chamado por outro programa (entrada ligada num cano), começa na
// espera leve: o mesmo Electron, só como Node, sem janela nem placa de vídeo. Fora disso, abre o app normal.
// O duplo clique no Finder não passa por aqui: abre CreatorOnAI-app direto.
#include <limits.h>
#include <mach-o/dyld.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

int main(int argc, char **argv) {
  char here[PATH_MAX], real[PATH_MAX], app[PATH_MAX], wait[PATH_MAX];
  uint32_t size = sizeof(here);
  if (_NSGetExecutablePath(here, &size) || !realpath(here, real)) return 1;
  *strrchr(real, '/') = 0;
  snprintf(app, sizeof(app), "%s/CreatorOnAI-app", real);
  snprintf(wait, sizeof(wait), "%s/../Resources/app.asar/dist/espera.cjs", real);

  struct stat in;
  int piped = fstat(0, &in) == 0 && (S_ISFIFO(in.st_mode) || S_ISSOCK(in.st_mode));
  if (piped && argc == 1 && !getenv("CREATORONAI_UI_SCRIPT") && !getenv("ELECTRON_RUN_AS_NODE")) {
    setenv("ELECTRON_RUN_AS_NODE", "1", 1);
    execv(app, (char *[]){app, wait, NULL});
  } else {
    argv[0] = app;
    execv(app, argv);
  }
  perror("CreatorOnAI");
  return 1;
}
