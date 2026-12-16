// get the ninja-keys element
const ninja = document.querySelector('ninja-keys');

// add the home and posts menu items
ninja.data = [{
    id: "nav-about",
    title: "About",
    section: "Navigation",
    handler: () => {
      window.location.href = "/";
    },
  },{id: "nav-publications",
          title: "Publications",
          description: "A collection of conference papers, journal articles, and workshop contributions from my doctoral studies. Go to Projects for more details about these publications.",
          section: "Navigation",
          handler: () => {
            window.location.href = "/publications/";
          },
        },{id: "nav-engagement",
          title: "Engagement",
          description: "Teaching, mentorship, and community outreach",
          section: "Navigation",
          handler: () => {
            window.location.href = "/teaching/";
          },
        },{id: "nav-projects",
          title: "Projects",
          description: "Projects from my doctoral studies, organized into three primary areas of focus.",
          section: "Navigation",
          handler: () => {
            window.location.href = "/projects/";
          },
        },{id: "nav-cv",
          title: "CV",
          description: "",
          section: "Navigation",
          handler: () => {
            window.location.href = "/cv/";
          },
        },{id: "projects-human-robot-interaction",
          title: 'Human-Robot Interaction',
          description: "Enabling robots to understand and anticipate human behavior",
          section: "Projects",handler: () => {
              window.location.href = "/projects/1_human_robot_interaction/";
            },},{id: "projects-swarm-robotics",
          title: 'Swarm Robotics',
          description: "Multi-robot coordination, localization, and programming frameworks",
          section: "Projects",handler: () => {
              window.location.href = "/projects/2_swarm_robotics/";
            },},{id: "projects-real-world-deployment",
          title: 'Real-World Deployment',
          description: "Addressing challenges of deploying algorithms on robot hardware",
          section: "Projects",handler: () => {
              window.location.href = "/projects/3_real_world_deployment/";
            },},{
      id: 'light-theme',
      title: 'Change theme to light',
      description: 'Change the theme of the site to Light',
      section: 'Theme',
      handler: () => {
        setThemeSetting("light");
      },
    },
    {
      id: 'dark-theme',
      title: 'Change theme to dark',
      description: 'Change the theme of the site to Dark',
      section: 'Theme',
      handler: () => {
        setThemeSetting("dark");
      },
    },
    {
      id: 'system-theme',
      title: 'Use system default theme',
      description: 'Change the theme of the site to System Default',
      section: 'Theme',
      handler: () => {
        setThemeSetting("system");
      },
    },];
