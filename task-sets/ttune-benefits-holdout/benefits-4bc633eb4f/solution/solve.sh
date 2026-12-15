#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 0,
    "eligible": false
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Kiara",
      "Ethan",
      "Naomi",
      "Maria",
      "Dmitri",
      "Daniel",
      "Hoa",
      "Elena",
      "Omar",
      "Noah"
    ],
    "unknown_members": []
  },
  "missing_information": [
    {
      "document": "childcare_receipt",
      "member": null
    }
  ],
  "snap": {
    "eligible": true,
    "monthly_benefit": 0
  },
  "wic": {
    "eligible_members": [
      "Ethan",
      "Daniel",
      "Hoa",
      "Elena",
      "Omar",
      "Noah"
    ],
    "unknown_members": []
  }
}
EOF
