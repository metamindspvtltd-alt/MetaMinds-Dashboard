try {
  if (localStorage.getItem("meta-minds-theme") !== "light") {
    document.documentElement.classList.add("dark");
  } else {
    document.documentElement.classList.remove("dark");
  }
} catch {
  document.documentElement.classList.add("dark");
}
